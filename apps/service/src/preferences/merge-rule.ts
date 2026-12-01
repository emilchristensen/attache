import { isPreferencePath, PreferenceStamp } from "./store.ts";
import { laterSaveRule } from "../replication/later-save-rule.ts";

/**
 * Settles a Preference two Machines changed (ADR 0005): the save with the later `updatedAt` is kept whole, never
 * merged field by field, and a tie goes to the Machine whose id sorts last. A Reset deletes the file and carries no
 * time, so a deletion always loses to a save: a Reset racing a save another Machine made before the next Replication
 * keeps that save. A side that does not parse loses to one that does. Every Machine picks the same winner.
 */
export const preferenceMergeRule = laterSaveRule({
  name: "preferences",
  appliesTo: isPreferencePath,
  schema: PreferenceStamp,
  tiebreak: (ours, theirs) => (ours.machine === theirs.machine ? 0 : ours.machine > theirs.machine ? 1 : -1),
});
