import type { ReaderView, RulesAuditView } from "@attache/contracts";
import { CAUGHT_KEPT_DAYS, type CaughtList } from "./caught-list.ts";
import type { RuleSet } from "./rule-set.ts";

/**
 * The rules part of the Audit (`GET /audit/rules`): every rule note with what it
 * matched on this Machine in the last 7 days (what a Noise rule kept out, what a
 * Signal rule brought forward) and why a note is not applied.
 * Rules run where Connections are read, so the caught list that matters is the
 * Reader's; on another Machine the answer names the Reader.
 */
export function auditRules(deps: { rules: RuleSet; caught: CaughtList; reader: () => ReaderView }): RulesAuditView {
  const notes = deps.rules.notes();
  const caught = deps.caught.byRule(notes.flatMap((n) => (n.rule ? [n.rule.id] : [])));
  const reader = deps.reader();
  return {
    rules: notes.map((n) => {
      const entries = n.rule ? (caught.get(n.rule.id) ?? []) : [];
      return { id: n.id, relPath: n.relPath, words: n.words, rule: n.rule, matches: entries.length, caught: entries, warnings: n.warnings };
    }),
    caughtOn: { thisMachine: reader.thisMachine, machine: reader.machine },
    keptDays: CAUGHT_KEPT_DAYS,
  };
}
