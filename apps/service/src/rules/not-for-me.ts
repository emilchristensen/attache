import { isRuleSource, type AttentionItemView, type NotForMeAnswer } from "@attache/contracts";
import { scopesOfRecord } from "../attention/engine.ts";
import type { Inbox } from "../attention/inbox.ts";
import type { Logger } from "../core/log.ts";
import type { MemoryStore } from "../memory/store.ts";
import { matchFacts } from "./matcher.ts";
import { readRuleNote, writeRuleNote } from "./rule-note.ts";
import type { RuleSet } from "./rule-set.ts";

/** Why Not for me cannot be done now, as the route says it. */
export class NotForMeError extends Error {
  readonly code: "invalid_scope" | "brain_format";

  constructor(code: "invalid_scope" | "brain_format", message: string) {
    super(message);
    this.code = code;
  }
}

export interface NotForMeDeps {
  inbox: Inbox;
  memory: MemoryStore;
  rules: RuleSet;
  log: Logger;
  /** Whether this Machine may write rules now: a data folder is open and the Brain format lets it (ADR 0008). */
  writable: () => boolean;
  /** The item as the Dashboard is served it, after a decision. */
  item: (id: string) => AttentionItemView | null;
}

const BRAIN_FORMAT_MESSAGE = "Not for me makes a rule every Machine must be able to read. Update Attache on your other Machines, then try again.";

/**
 * Not for me (spec #158): the owner says an item should never have been in the Inbox. It writes a Noise rule note at
 * the scope the owner chose, then closes the item, then every other open item the rule matches, each as Not for me
 * naming the rule. Undo (`reopen` on any item it closed) removes the rule note through the Change log and reopens
 * every item the decision closed. The rule keeps matching things out at intake like any other rule.
 */
export class NotForMe {
  private readonly d: NotForMeDeps;

  constructor(deps: NotForMeDeps) {
    this.d = deps;
  }

  /** Whether Not for me is offered at all on this Machine now. */
  offered(): boolean {
    return this.d.writable();
  }

  decide(id: string, input: { scope: string; reason?: string | undefined }, actor: string): NotForMeAnswer {
    const rec = this.d.inbox.records().find((r) => r.id === id);
    if (!rec) throw new Error("not_found");
    const source = rec.item.sourceKind;
    const scope = scopesOfRecord(rec).find((s) => s.id === input.scope);
    if (!scope || !isRuleSource(source)) throw new NotForMeError("invalid_scope", "This item does not offer that scope for Not for me. Choose one the panel lists.");
    if (!this.d.writable()) throw new NotForMeError("brain_format", BRAIN_FORMAT_MESSAGE);
    // The rule first: if it cannot be written, nothing is closed.
    const note = writeRuleNote(this.d.memory, { words: scope.title, kind: "noise", source, conditions: scope.conditions, origin: "not_for_me", reason: input.reason }, "user");
    this.d.rules.reload();
    const rule = { id: note.id, relPath: note.relPath, rule: scope.rule };
    this.d.inbox.decide(id, "not_for_me", actor, { rule });
    const others = this.d.inbox
      .openRecords()
      .filter((r) => r.id !== id && r.item.sourceKind === source && matchFacts(source, r.item.facts ?? {}, [{ id: note.id, kind: "noise", source, conditions: scope.conditions }]).verdict === "noise");
    for (const r of others) this.d.inbox.decide(r.id, "not_for_me", actor, { rule });
    return { item: this.d.item(id)!, rule: { ...rule, title: scope.title }, closed: others.map((r) => r.id) };
  }

  /**
   * Undo of an item closed as Not for me: remove the rule note it made, through the Change log, and reopen every item
   * that decision closed. Null when the item was not closed as Not for me, so `reopen` does what it always does.
   */
  undo(id: string, actor: string): AttentionItemView | null {
    const rec = this.d.inbox.records().find((r) => r.id === id);
    const rule = rec?.decision?.decision === "not_for_me" ? rec.decision.rule : undefined;
    if (!rule) return null;
    this.removeRule(rule);
    const closed = this.d.inbox.records().filter((r) => r.decision?.decision === "not_for_me" && r.decision.rule?.id === rule.id);
    for (const r of closed) this.d.inbox.decide(r.id, "reopen", actor);
    return this.d.item(id);
  }

  /** The rule note goes only while it is still the rule the decision made; one already removed or reverted stays so. */
  private removeRule(rule: { id: string; relPath: string }): void {
    const at = this.d.rules.notes().find((n) => n.id === rule.id)?.relPath ?? rule.relPath;
    if (!this.d.memory.exists(at) || readRuleNote(at, this.d.memory.read(at)).id !== rule.id) {
      this.d.log.info("the rule a Not for me decision made is already gone; reopening its items", { rule: rule.id });
      return;
    }
    this.d.memory.deleteMemory(at, { reason: "Undo of Not for me" }, "user");
    this.d.rules.reload();
  }
}
