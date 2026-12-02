import { conditionsText, isRuleSource, parseConditions, RULE_ORIGIN_WORDS, RULE_SOURCE_LABELS, RULE_SOURCES, type Rule, type RuleCondition, type RuleKind, type RuleOriginKind, type RuleSource, type RuleWarning } from "@attache/contracts";
import { parseMarkdown, parseStateEntries } from "../memory/markdown.ts";
import { RULES_AREA, type WriteActor } from "../memory/policy.ts";
import type { MemoryStore } from "../memory/store.ts";

/**
 * Rule notes (ADR 0009): notes of type `rule` in the Rules area, `memory/rules/`.
 * A rule note is an ordinary memory note, so it is indexed, recalled, listed in
 * the Change log and can be reverted; its Current State holds the rule as
 * readable text that parses back to data:
 *
 *   # Gmail: newsletters from shop.example are noise
 *   ## Current State
 *   - **Rule** (2026-12-01): noise
 *   - **Source** (2026-12-01): Gmail
 *   - **Conditions** (2026-12-01): sender domain ends with `shop.example`
 *   - **Origin** (2026-12-01): Not for me
 *   - **Reason** (2026-12-01): I never read them
 *
 * The title is the rule in plain words. Origin and Reason may be left out (a rule
 * written by hand); a note whose Rule, Source or Conditions cannot be read is not
 * applied and is reported in the Audit, never guessed at.
 *
 * Cross-version contract: the folder, the `rule` type and these subjects are the
 * Brain format's Rules area (format 2, `replication/brain-format.ts`); never rename them.
 */
export const RULES_DIR = RULES_AREA;

const SUBJECT = { rule: "Rule", source: "Source", conditions: "Conditions", origin: "Origin", reason: "Reason" } as const;

/** A rule note as read: its rule when it parses, and why not when it does not. */
export interface RuleNoteReading {
  id: string | null;
  relPath: string;
  words: string;
  rule: Rule | null;
  warnings: RuleWarning[];
}

export function readRuleNote(relPath: string, text: string): RuleNoteReading {
  const parsed = parseMarkdown(text, relPath.split("/").pop()!.replace(/\.md$/, ""));
  const id = typeof parsed.frontmatter.id === "string" && parsed.frontmatter.id.trim() ? parsed.frontmatter.id.trim() : null;
  const words = parsed.title;
  const state = new Map(parseStateEntries(text).map((e) => [e.subject.trim().toLowerCase(), e] as const));
  const fact = (subject: string) => state.get(subject.toLowerCase());
  const refuse = (message: string): RuleNoteReading => ({ id, relPath, words, rule: null, warnings: [{ code: "unparseable", message: `${message} The rule is not applied until the note is fixed.` }] });

  const kind = /^(noise|signal)\b/i.exec(fact(SUBJECT.rule)?.value.trim() ?? "")?.[1]?.toLowerCase() as RuleKind | undefined;
  if (!kind) return refuse(`The note's **${SUBJECT.rule}** must say noise or signal.`);
  const source = sourceOf(fact(SUBJECT.source)?.value ?? "");
  if (!source) return refuse(`The note's **${SUBJECT.source}** must name one of ${RULE_SOURCES.map((s) => RULE_SOURCE_LABELS[s]).join(", ")}.`);
  const conditions = parseConditions(source, fact(SUBJECT.conditions)?.value ?? "");
  if (!conditions.ok) return refuse(`The note's **${SUBJECT.conditions}** cannot be read: ${conditions.message}`);
  const origin = fact(SUBJECT.origin);
  const reason = fact(SUBJECT.reason)?.value.trim() || null;
  return {
    id,
    relPath,
    words,
    rule: { id: id ?? relPath, relPath, words, kind, source, conditions: conditions.conditions, origin: { kind: originOf(origin?.value ?? ""), date: origin?.date ?? null }, reason },
    warnings: [],
  };
}

function sourceOf(value: string): RuleSource | null {
  const v = value.trim().toLowerCase();
  if (isRuleSource(v)) return v;
  return RULE_SOURCES.find((s) => RULE_SOURCE_LABELS[s].toLowerCase() === v) ?? null;
}

function originOf(value: string): RuleOriginKind {
  const v = value.trim().toLowerCase();
  const kinds = Object.keys(RULE_ORIGIN_WORDS) as RuleOriginKind[];
  return kinds.find((k) => v.startsWith(RULE_ORIGIN_WORDS[k].toLowerCase()) || v.startsWith(k)) ?? "by_hand";
}

/** A rule to write as a note: what Not for me, a typed rule or an accepted learned rule hands over. */
export interface RuleNoteDraft {
  words: string;
  kind: RuleKind;
  source: RuleSource;
  conditions: RuleCondition[];
  origin: Exclude<RuleOriginKind, "by_hand">;
  reason?: string | undefined;
}

/** A rule note's Current State as facts: what `writeRuleNote` writes, and what a learned rule's Proposal applies. */
export function ruleNoteFacts(draft: Omit<RuleNoteDraft, "words">): Array<{ subject: string; value: string }> {
  return [
    { subject: SUBJECT.rule, value: draft.kind },
    { subject: SUBJECT.source, value: RULE_SOURCE_LABELS[draft.source] },
    { subject: SUBJECT.conditions, value: conditionsText(draft.source, draft.conditions) },
    { subject: SUBJECT.origin, value: RULE_ORIGIN_WORDS[draft.origin] },
    ...(draft.reason?.trim() ? [{ subject: SUBJECT.reason, value: draft.reason.trim() }] : []),
  ];
}

/**
 * Write a rule note through the memory writer, so it is indexed and recorded in
 * the Change log like any save, and answer its path and rule id. Throws when a
 * condition would not read back.
 * The caller decides whether the Brain format lets this Machine write the Rules
 * area yet (ADR 0008).
 */
export function writeRuleNote(memory: MemoryStore, draft: RuleNoteDraft, actor: WriteActor): { relPath: string; id: string } {
  const state = ruleNoteFacts(draft);
  const { relPath } = memory.createMemory({ type: "rule", title: draft.words, state, provenance: actor === "user" ? "user-stated" : "inferred" }, actor);
  // The rule's id is the note's `id`, as every Machine reads it back.
  return { relPath, id: readRuleNote(relPath, memory.read(relPath)).id ?? relPath };
}
