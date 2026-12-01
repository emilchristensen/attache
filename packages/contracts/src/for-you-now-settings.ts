/**
 * What Settings' For you now part reads and sends: the meeting prep lead time with where it comes from, this
 * Machine's Learn my timing switch, and Clear history. The lead time is a Preference (ADR 0005): it replicates with
 * the Brain and follows the owner to every Machine; no Preference means the default.
 */
import { z } from "zod";
import { DEFAULT_MEETING_PREP_LEAD_MS } from "./for-you-now.ts";
import { MINUTE_MS } from "./zoned-time.ts";

/** The shortest and longest meeting prep lead time the owner can set, in whole minutes. */
export const LEAD_TIME_MIN_MINUTES = 5;
export const LEAD_TIME_MAX_MINUTES = 120;
/** The lead time when no Preference says otherwise: the shared rules' default. */
export const DEFAULT_LEAD_TIME_MINUTES = DEFAULT_MEETING_PREP_LEAD_MS / MINUTE_MS;

export const LeadTimeMinutes = z.int().min(LEAD_TIME_MIN_MINUTES).max(LEAD_TIME_MAX_MINUTES);

/** Where the lead time in force comes from: no Preference, one the owner set, or a learned one the owner approved. */
export const LeadTimeSource = z.enum(["default", "set", "learned"]);
export type LeadTimeSource = z.infer<typeof LeadTimeSource>;

/** The meeting prep lead time in force, the one `GET /for-you-now` uses. */
export const EffectiveLeadTime = z.object({
  minutes: LeadTimeMinutes,
  source: LeadTimeSource,
  /** When the Preference was saved (ISO 8601), or null for the default. */
  updatedAt: z.iso.datetime().nullable(),
});
export type EffectiveLeadTime = z.infer<typeof EffectiveLeadTime>;

/** `GET /for-you-now/settings`, and what the lead-time routes answer. */
export const ForYouNowSettings = z.object({
  leadTime: EffectiveLeadTime,
  /** Whether this Machine records interactions and offers learned lead times. */
  learning: z.boolean(),
  /** A learned lead time waiting for review; #117 gives it its shape. */
  learned: z.null(),
});
export type ForYouNowSettings = z.infer<typeof ForYouNowSettings>;

/** `PUT /for-you-now/lead-time`: the lead time the owner sets by hand. */
export const SetLeadTimeRequest = z.object({ minutes: LeadTimeMinutes });
export type SetLeadTimeRequest = z.infer<typeof SetLeadTimeRequest>;

/** `PUT /for-you-now/learning`: switch Learn my timing on this Machine. */
export const ForYouNowLearningInput = z.object({ on: z.boolean() });
export type ForYouNowLearningInput = z.infer<typeof ForYouNowLearningInput>;

/** What `DELETE /for-you-now/interactions` answers: how many events Clear history removed. */
export interface ClearedInteractionHistory {
  removed: number;
}
