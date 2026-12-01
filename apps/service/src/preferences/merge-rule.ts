import { isPreferencePath, PreferenceStamp } from "./store.ts";
import type { MergeInput, MergeOutcome, MergeRule } from "../replication/seams.ts";

function stamped(content: string | null): { content: string; at: number; machine: string } | null {
  if (content === null) return null;
  try {
    const parsed = PreferenceStamp.safeParse(JSON.parse(content));
    return parsed.success ? { content, at: Date.parse(parsed.data.updatedAt), machine: parsed.data.machine } : null;
  } catch {
    return null;
  }
}

/**
 * Settles a Preference two Machines changed (ADR 0005): the save with the later `updatedAt` is kept whole, never
 * merged field by field, and a tie goes to the Machine whose id sorts last. A Reset deletes the file and carries no
 * time, so a deletion always loses to a save: a Reset racing a save another Machine made before the next Replication
 * keeps that save. A side that does not parse loses to one that does. Every Machine picks the same winner.
 */
export const preferenceMergeRule: MergeRule = {
  name: "preferences",
  appliesTo: isPreferencePath,
  merge({ ours, theirs }: MergeInput): MergeOutcome | null {
    const a = stamped(ours);
    const b = stamped(theirs);
    if (!a || !b) {
      const kept = a ?? b;
      return kept ? { content: kept.content } : null;
    }
    if (a.at !== b.at) return { content: a.at > b.at ? a.content : b.content };
    if (a.machine !== b.machine) return { content: a.machine > b.machine ? a.content : b.content };
    return { content: a.content > b.content ? a.content : b.content };
  },
};
