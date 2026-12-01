import { conditionsText, parseConditions, type RuleEditInput } from "@attache/contracts";
import { HttpError } from "../http/router.ts";
import type { MemoryStore } from "../memory/store.ts";
import type { RuleNoteReading } from "./rule-note.ts";
import type { RuleSet } from "./rule-set.ts";

/** Why the owner changed a rule, as the note's History and the Change log say. */
const NARROWED = "changed in the Audit";
const REMOVED = "removed in the Audit";

export interface RuleEditDeps {
  memory: MemoryStore;
  rules: RuleSet;
}

/**
 * The rule note an id names: a rule's id (the note's `id`, else its path), or
 * the path of a note that does not parse, so the Audit can remove that too.
 */
export function ruleNote(rules: RuleSet, id: string): RuleNoteReading {
  const note = rules.notes().find((n) => (n.rule?.id ?? n.id) === id || n.relPath === id);
  if (!note) throw new HttpError(404, "not_found", "That rule is not in the Brain any more. Reload the Audit.");
  return note;
}

/**
 * Narrow or reword a rule from the Audit (`PUT /rules/:id`): new conditions
 * replace the note's **Conditions** as a correction, new words become its
 * title. Each is its own change in the Change log, so each can be reverted.
 * Conditions are checked against the rule's source before anything is written.
 */
export function editRule(deps: RuleEditDeps, id: string, input: RuleEditInput): string {
  const note = ruleNote(deps.rules, id);
  if (!note.rule) throw new HttpError(409, "rule_unreadable", "This note cannot be read as a rule, so it cannot be changed here. Fix it in the Library, or remove it.");
  const { rule } = note;
  const parsed = input.conditions === undefined ? null : parseConditions(rule.source, input.conditions);
  if (parsed && !parsed.ok) throw new HttpError(400, "invalid_request", parsed.message);
  const conditions = parsed ? conditionsText(rule.source, parsed.conditions) : null;
  if (conditions !== null && conditions !== conditionsText(rule.source, rule.conditions)) {
    deps.memory.correct(note.relPath, { subject: "Conditions", value: conditions, reason: NARROWED }, "user");
  }
  if (input.words !== undefined && input.words !== note.words) deps.memory.retitle(note.relPath, { title: input.words, reason: NARROWED }, "user");
  deps.rules.reload();
  return note.relPath;
}

/** Remove a rule from the Audit (`DELETE /rules/:id`): its note leaves the Brain through the Change log, so Revert brings it back. */
export function removeRule(deps: RuleEditDeps, id: string): void {
  const note = ruleNote(deps.rules, id);
  deps.memory.deleteMemory(note.relPath, { reason: REMOVED }, "user");
  deps.rules.reload();
}
