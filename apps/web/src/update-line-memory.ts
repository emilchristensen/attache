import { createSettledMemory } from "./settled-memory.ts";
import { UPDATED_LINE_MS } from "./update-line.ts";

/**
 * The lines under the masthead the owner dismissed, by line key (`update-line.ts`), in this browser only. A dismissed
 * line shows for one day at most anyway, so its key is forgotten after a week.
 */
const memory = createSettledMemory("attache.update-line.dismissed", 7 * UPDATED_LINE_MS);

/** The dismissed line keys, and a way to dismiss one. */
export function useDismissedUpdateLines(): { dismissed: ReadonlySet<string>; dismiss: (key: string) => void } {
  const { settled, settle } = memory.useSettled();
  return { dismissed: settled, dismiss: settle };
}
