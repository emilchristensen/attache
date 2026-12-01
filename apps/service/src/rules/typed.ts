import { conditionsText, conditionsWords, parseConditions, type RuleDraft, type RuleDraftInput, type RuleSaveInput, type RuleSource } from "@attache/contracts";
import type { Db } from "../core/db.ts";
import type { ConnectionRecord } from "../connectors/types.ts";
import type { MemoryStore } from "../memory/store.ts";
import type { ModelProvider } from "../models/providers.ts";
import { askForRule, readDraftAnswer } from "./draft.ts";
import { observationFacts, type RuleFacts } from "./observation-facts.ts";
import { previewRule, storedObservations, unreadPlaces } from "./preview.ts";
import { writeRuleNote } from "./rule-note.ts";
import type { RuleSet } from "./rule-set.ts";

/** Why a typed rule cannot be drafted or saved now, as the route says it. */
export class TypedRuleError extends Error {
  readonly code: "model_required" | "brain_format" | "invalid_request";

  constructor(code: TypedRuleError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export interface TypedRuleDeps {
  db: Db;
  memory: MemoryStore;
  rules: RuleSet;
  model: () => Promise<ModelProvider | null>;
  connections: () => readonly ConnectionRecord[];
  /** Whether this Machine may write rules now: a data folder is open and the Brain format lets it (ADR 0008). */
  writable: () => boolean;
  now: () => Date;
}

const MODEL_REQUIRED = "Typing a rule needs a model. Connect one in Connections.";
const BRAIN_FORMAT = "A rule must be readable on every Machine. Update Attache on your other Machines, then try again.";

/** Slack's watched channels, as Connections lists them (channel ids). */
const watchedChannels = (rec: ConnectionRecord): string[] =>
  String(rec.settings.channels ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

/**
 * Typed rules (spec #158): the owner says a rule in words, the model drafts its conditions from the vocabulary, the
 * owner sees what it would have matched, and a confirmed draft is saved as a rule note with origin typed.
 */
export class TypedRules {
  private readonly d: TypedRuleDeps;

  constructor(deps: TypedRuleDeps) {
    this.d = deps;
  }

  async typing(): Promise<{ model: boolean; writable: boolean }> {
    return { model: (await this.d.model()) !== null, writable: this.d.writable() };
  }

  /** `POST /rules/draft`. Throws `TypedRuleError` without a model, and `RuleDraftError` when the words do not make a rule. */
  async draft(input: RuleDraftInput): Promise<RuleDraft> {
    const model = await this.d.model();
    if (!model) throw new TypedRuleError("model_required", MODEL_REQUIRED);
    const { source, conditions } = readDraftAnswer(await askForRule(model, input), input.source);
    const rule = { kind: input.kind, source, conditions };
    return {
      words: input.words,
      ...rule,
      conditionsText: conditionsText(source, conditions),
      plainWords: conditionsWords(source, conditions),
      preview: previewRule(this.d.db, this.d.now(), rule),
      warnings: unreadPlaces(rule, this.readFacts(source)),
    };
  }

  /** `POST /rules`: write the confirmed draft as a rule note, origin typed. Answers the note's path. */
  save(input: RuleSaveInput): string {
    if (!this.d.writable()) throw new TypedRuleError("brain_format", BRAIN_FORMAT);
    const parsed = parseConditions(input.source, input.conditions);
    if (!parsed.ok) throw new TypedRuleError("invalid_request", parsed.message);
    const { relPath } = writeRuleNote(this.d.memory, { words: input.words, kind: input.kind, source: input.source, conditions: parsed.conditions, origin: "typed", reason: input.reason }, "user");
    this.d.rules.reload();
    return relPath;
  }

  /**
   * What this Machine reads from a source, as facts: every observation its connected Connections stored. A Slack
   * channel counts as read only when it is watched, not because a mention or direct message came from it. The Audit
   * uses it too, to warn about a Signal rule naming a place no Connection reads.
   */
  readFacts(source: RuleSource): RuleFacts[] {
    const connected = this.d.connections().filter((c) => c.kind === source && c.status === "connected");
    if (!connected.length) return [];
    const stored = storedObservations(this.d.db, source);
    if (source !== "slack") return stored.map((o) => observationFacts(source, o));
    const watched = connected.flatMap((c) => (c.readScopes.includes("channels") ? watchedChannels(c) : []));
    return [...stored.filter((o) => o.kind === "slack_channel_message").map((o) => observationFacts(source, o)), ...watched.map((id) => ({ channel: id }))];
  }
}
