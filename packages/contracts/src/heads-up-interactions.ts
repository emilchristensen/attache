/**
 * What the owner did with a Heads-up occurrence, as this Machine's interaction history keeps it. Clients send what
 * only they can see (`POST /for-you-now/interactions`); the service records decisions from the Inbox decision itself
 * and the occurrences that passed with none, so no client can forget them or send them twice.
 */
import { z } from "zod";

/** What a Dashboard sees: an entry drawn, how long it was on screen while the page was visible, and an entry opened in place. */
export const CLIENT_INTERACTION_EVENTS = ["shown", "visible", "opened"] as const;
/**
 * What the service records from Start working, Snooze, Done, Dismiss and Not for me, wherever the decision was made.
 * `not_for_me` is its own event, not `dismissed`: a Heads-up the owner calls Not for me was wrong, which is stronger
 * evidence than a Dismiss (spec #158).
 */
export const DECISION_INTERACTION_EVENTS = ["started", "snoozed", "done", "dismissed", "not_for_me"] as const;
export const INTERACTION_EVENTS = [...CLIENT_INTERACTION_EVENTS, ...DECISION_INTERACTION_EVENTS, "expired"] as const;
export type InteractionEvent = (typeof INTERACTION_EVENTS)[number];

/** The most events one request carries; a page that has been open a long time sends its backlog in pieces. */
export const INTERACTION_BATCH_LIMIT = 200;
/** The longest visible time one event reports: a day, so a clock jump in the browser cannot record a week. */
export const VISIBLE_MS_LIMIT = 24 * 60 * 60 * 1000;

/** One event a client sends. `visible` carries the time since that entry's last `visible` event. */
export const HeadsUpInteractionInput = z
  .object({
    /** The Heads-up occurrence (`headsUpOccurrenceId`). */
    occurrenceId: z.string().regex(/^[0-9a-f]{32}$/),
    /** The Inbox item's key. */
    itemKey: z.string().min(1).max(1000),
    /** The For you now reason, such as "meeting-prep". */
    reason: z.string().min(1).max(100),
    event: z.enum(CLIENT_INTERACTION_EVENTS),
    /** When it happened, by the client's clock. */
    at: z.string().datetime({ offset: true }),
    /** For `visible`: milliseconds the entry was on screen while the page was visible. */
    visibleMs: z.number().int().nonnegative().max(VISIBLE_MS_LIMIT).optional(),
    /** For `shown`: when the reason ends by itself, as the entry said, so housekeeping can tell when it passed. */
    endsAt: z.string().datetime().nullable().optional(),
  })
  .refine((e) => (e.event === "visible") === (e.visibleMs !== undefined), { message: "visibleMs belongs to visible events, and every visible event has one", path: ["visibleMs"] });
export type HeadsUpInteractionInput = z.infer<typeof HeadsUpInteractionInput>;

/**
 * `POST /for-you-now/interactions`. Each event is checked on its own, so one the service cannot read is dropped
 * (and logged) without losing the others.
 */
export const HeadsUpInteractionBatch = z.object({ events: z.array(z.unknown()).max(INTERACTION_BATCH_LIMIT) });

/** One event in this Machine's interaction history (`GET /for-you-now/interactions`). */
export interface HeadsUpInteraction {
  occurrenceId: string;
  itemKey: string;
  reason: string;
  event: InteractionEvent;
  /** When it happened (ISO 8601 in UTC). An `expired` event is at the moment its reason ended. */
  at: string;
  /** For `visible`: milliseconds on screen while the page was visible. */
  visibleMs: number | null;
  /** For a meeting prep decision: the meeting's start, the instant the occurrence is about. */
  about: string | null;
  /** When the occurrence's reason ends by itself, if known (ISO 8601 in UTC). */
  endsAt: string | null;
  /** For a decision: whether the entry was in For you now when it was made. */
  inForYouNow: boolean | null;
}

/** What `GET /for-you-now/interactions` answers: this Machine's whole history, oldest first. */
export interface InteractionHistoryView {
  events: HeadsUpInteraction[];
}

/** What `POST /for-you-now/interactions` answers, always with 202: how many events it kept. */
export interface HeadsUpInteractionReceipt {
  stored: number;
}
