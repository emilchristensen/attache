import type { ReaderView, Rule, RuleSource, RulesAuditView, RuleWarning } from "@attache/contracts";
import { CAUGHT_KEPT_DAYS, type CaughtList } from "./caught-list.ts";
import type { RuleFacts } from "./observation-facts.ts";
import { unreadPlaces } from "./preview.ts";
import type { RuleSet } from "./rule-set.ts";

/**
 * The rules part of the Audit (`GET /audit/rules`): every rule note with what it
 * matched on this Machine in the last 7 days (what a Noise rule kept out, what a
 * Signal rule brought forward) and why a note is not applied.
 * Rules run where Connections are read, so the caught list that matters is the
 * Reader's; on another Machine the answer names the Reader.
 * On the Reader a Signal rule naming a place no Connection reads is warned, as its
 * draft was; another Machine cannot tell what the Reader reads, so it warns of none.
 */
export function auditRules(deps: { rules: RuleSet; caught: CaughtList; reader: () => ReaderView; read: (source: RuleSource) => readonly RuleFacts[] }): RulesAuditView {
  const notes = deps.rules.notes();
  const caught = deps.caught.byRule(notes.flatMap((n) => (n.rule ? [n.rule.id] : [])));
  const reader = deps.reader();
  const unread = reader.thisMachine ? unreadPlacesOf(deps.read) : () => [];
  return {
    rules: notes.map((n) => {
      const entries = n.rule ? (caught.get(n.rule.id) ?? []) : [];
      const warnings = n.rule ? [...n.warnings, ...unread(n.rule)] : n.warnings;
      return { id: n.id, relPath: n.relPath, words: n.words, rule: n.rule, matches: entries.length, caught: entries, warnings };
    }),
    caughtOn: { thisMachine: reader.thisMachine, machine: reader.machine },
    keptDays: CAUGHT_KEPT_DAYS,
  };
}

/** A Signal rule's unread-place warnings, reading each source's facts at most once per Audit. */
function unreadPlacesOf(read: (source: RuleSource) => readonly RuleFacts[]): (rule: Rule) => RuleWarning[] {
  const facts = new Map<RuleSource, readonly RuleFacts[]>();
  return (rule) => {
    if (rule.kind !== "signal") return [];
    if (!facts.has(rule.source)) facts.set(rule.source, read(rule.source));
    return unreadPlaces(rule, facts.get(rule.source)!);
  };
}
