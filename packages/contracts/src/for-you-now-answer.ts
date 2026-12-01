/**
 * What `GET /for-you-now` answers: For you now as the service works it out (`curateForYouNow`), in a shape any client
 * can check before it draws it. An entry names its Inbox item by id, since every client already holds the open Inbox
 * and draws the item as it is now. The reason is an open string with its words beside it, so a reason the service
 * adds reaches a client that has never heard of it.
 */
import { z } from "zod";
import type { ForYouNowResult } from "./for-you-now.ts";

export const ForYouNowAnswerEntry = z.object({
  /** The open Inbox item's id. */
  itemId: z.string().min(1),
  /** The reason's id, such as "meeting-prep"; a client draws one it does not know in a neutral style. */
  reason: z.string().min(1),
  /** What the reason says, in place of the row's source line. */
  reasonText: z.string().min(1),
  /** The Heads-up occurrence (`headsUpOccurrenceId`). */
  occurrenceId: z.string().regex(/^[0-9a-f]{32}$/),
  /** When the reason ends by itself (ISO 8601 in UTC), or null when only a decision ends it. */
  endsAt: z.string().datetime().nullable(),
});
export type ForYouNowAnswerEntry = z.infer<typeof ForYouNowAnswerEntry>;

export const ForYouNowAnswer = z.object({
  entries: z.array(ForYouNowAnswerEntry),
  /** How many more items have a reason than are listed: "N more in the Inbox". */
  moreInInbox: z.number().int().nonnegative(),
  /** The one quiet line when no reason applies, else null. */
  quiet: z.string().min(1).nullable(),
  /**
   * The meeting prep lead time this answer was worked out with, in milliseconds, so a client's clock reads meeting
   * prep's boundaries at the lead time the list it draws used.
   */
  meetingPrepLeadMs: z.number().int().nonnegative(),
});
export type ForYouNowAnswer = z.infer<typeof ForYouNowAnswer>;

/** The answer for a result of the shared rules. Every entry the rules give carries its reason's words. */
export function forYouNowAnswer({ entries, moreInInbox, quiet, meetingPrepLeadMs }: ForYouNowResult): ForYouNowAnswer {
  return {
    entries: entries.map(({ item, reason, reasonText, occurrenceId, endsAt }) => {
      if (reasonText === null) throw new Error(`For you now's rules gave ${item.id} no reason words.`);
      return { itemId: item.id, reason, reasonText, occurrenceId, endsAt };
    }),
    moreInInbox,
    quiet,
    meetingPrepLeadMs,
  };
}
