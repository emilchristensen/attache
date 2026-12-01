import type { z } from "zod";
import type { MergeInput, MergeOutcome, MergeRule } from "./seams.ts";

/** What a file settled by `laterSaveRule` carries: when it was saved (ISO 8601). */
interface Dated {
  updatedAt: string;
}

export interface LaterSaveRuleSpec<T extends Dated> {
  name: string;
  appliesTo(path: string): boolean;
  /** The file's shape; a side that does not parse loses to one that does. */
  schema: z.ZodType<T>;
  /**
   * Settles two saves with the same `updatedAt`: positive keeps ours, negative theirs, zero falls through to comparing
   * the contents, so every Machine still picks the same winner.
   */
  tiebreak?: (ours: T, theirs: T) => number;
}

function parsed<T>(content: string | null, schema: z.ZodType<T>): { content: string; value: T } | null {
  if (content === null) return null;
  try {
    const result = schema.safeParse(JSON.parse(content));
    return result.success ? { content, value: result.data } : null;
  } catch {
    return null;
  }
}

/**
 * A merge rule for a file both Machines changed that is kept whole, never merged field by field: the save with the
 * later `updatedAt` wins, a tie goes to `tiebreak` and then to the contents, and a side that was deleted or does not
 * parse loses to one that does. Every Machine picks the same winner, so they agree without asking the owner.
 */
export function laterSaveRule<T extends Dated>(spec: LaterSaveRuleSpec<T>): MergeRule {
  return {
    name: spec.name,
    appliesTo: (path) => spec.appliesTo(path),
    merge({ ours, theirs }: MergeInput): MergeOutcome | null {
      const a = parsed(ours, spec.schema);
      const b = parsed(theirs, spec.schema);
      if (!a || !b) {
        const kept = a ?? b;
        return kept ? { content: kept.content } : null;
      }
      const order = Date.parse(a.value.updatedAt) - Date.parse(b.value.updatedAt) || (spec.tiebreak?.(a.value, b.value) ?? 0);
      if (order !== 0) return { content: order > 0 ? a.content : b.content };
      return { content: a.content > b.content ? a.content : b.content };
    },
  };
}
