import { createSettledMemory } from "./settled-memory.ts";

/**
 * What the owner settled with Got it on The Daily Briefing area, per occurrence key, in this browser only: it is not
 * stored in the service and does not replicate (#15 moves it there). Keys are occurrences such as `briefing:<id>`,
 * never clock times, so a settled briefing stays settled after a time zone change. Opening a folded briefing again
 * takes its key back out. Occurrences are forgotten after a week; none of today's kinds can apply again by then.
 */
const memory = createSettledMemory("attache.heads-ups.settled", 7 * 24 * 3_600_000);

/** Remember one occurrence as settled, dropping ones older than a week. */
export const settleHeadsUp = memory.settle;

/** Forget that one occurrence was settled: the owner opened it again. */
export const unsettleHeadsUp = memory.unsettle;

/** The settled occurrence keys, and ways to settle one and to open it again. */
export const useSettledHeadsUps = memory.useSettled;
