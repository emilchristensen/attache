import { curateForYouNow, ForYouNowAnswer, type AttentionItemView, type BriefingView, type ForYouNowEntry } from "@attache/contracts";

/**
 * An entry as the Dashboard draws it. Its reason is any string, since the service may send a reason this Dashboard
 * does not know; the reason's words come with it, and the row draws every reason alike.
 */
export type DrawnEntry = Omit<ForYouNowEntry, "reason"> & { reason: string };

export interface DrawnForYouNow {
  entries: DrawnEntry[];
  moreInInbox: number;
  quiet: string | null;
  /** The meeting prep lead time the list was worked out with: Home's clock reads meeting prep's boundaries at it. */
  meetingPrepLeadMs: number;
}

export interface ToDrawInput {
  /** What `GET /for-you-now` last answered, unchecked; null while Adaptive For you now is off or nothing usable came back. */
  answer: unknown;
  /** The open Inbox items the Dashboard holds, in the Inbox's order. */
  items: readonly AttentionItemView[];
  briefing: BriefingView | null;
  now: number;
  timeZone: string;
}

/** The service's answer on the items the Dashboard holds; null when it does not validate or names an item not held. */
function onHeldItems(answer: unknown, items: readonly AttentionItemView[]): DrawnForYouNow | null {
  const parsed = ForYouNowAnswer.safeParse(answer);
  if (!parsed.success) return null;
  const held = new Map(items.map((item) => [item.id, item]));
  const entries = parsed.data.entries.flatMap(({ itemId, ...entry }): DrawnEntry[] => {
    const item = held.get(itemId);
    return item ? [{ item, ...entry }] : [];
  });
  if (entries.length !== parsed.data.entries.length) return null;
  const { moreInInbox, quiet, meetingPrepLeadMs } = parsed.data;
  return { entries, moreInInbox, quiet, meetingPrepLeadMs };
}

/**
 * For you now as the Dashboard draws it: the service's answer when there is one it can draw, else its own by the same
 * shared rules with the default lead time, which is exactly what it showed before the service worked it out. An answer
 * that does not validate, or that names an item the Dashboard's Inbox read does not hold yet, is not drawn; the
 * Dashboard's own answer shows instead, with no error, until the next ask.
 */
export function forYouNowToDraw({ answer, items, briefing, now, timeZone }: ToDrawInput): DrawnForYouNow {
  return (answer !== null && onHeldItems(answer, items)) || curateForYouNow({ items, briefing, now, timeZone });
}
