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

/**
 * One meeting whose prep the owner started, and how long before its start: the evidence for a learned lead time.
 * Never a title or an attendee; Settings words the day from `meetingStart` in the viewer's zone.
 */
export const LeadTimeObservation = z.object({
  /** When the meeting started (ISO 8601 in UTC). */
  meetingStart: z.iso.datetime(),
  /** When the owner started its prep (ISO 8601 in UTC). */
  openedAt: z.iso.datetime(),
  /** Whole minutes between the two. */
  leadMinutes: z.int().positive(),
});
export type LeadTimeObservation = z.infer<typeof LeadTimeObservation>;

/** The meeting prep lead time in force, the one `GET /for-you-now` uses. */
export const EffectiveLeadTime = z.object({
  minutes: LeadTimeMinutes,
  source: LeadTimeSource,
  /** When the Preference was saved (ISO 8601), or null for the default. For a learned one, the day it was approved. */
  updatedAt: z.iso.datetime().nullable(),
  /** For a learned lead time: the observations the owner approved it from. */
  learnedFrom: z.array(LeadTimeObservation).min(1).optional(),
});
export type EffectiveLeadTime = z.infer<typeof EffectiveLeadTime>;

/**
 * A learned lead time waiting for the owner's review on this Machine: Attache offers it, and nothing changes until the
 * owner presses Use it. Never a Proposal: a Proposal changes the Brain, and this changes a Preference.
 */
export const LearnedLeadTime = z.object({
  /** Names it in `POST /for-you-now/learned/:id/use` and `/reject`. */
  id: z.string().min(1),
  /** The lead time offered, in minutes. */
  minutes: LeadTimeMinutes,
  /** The meetings it was learned from, oldest first. */
  evidence: z.array(LeadTimeObservation).min(1),
  /** When Attache offered it (ISO 8601). */
  offeredAt: z.iso.datetime(),
});
export type LearnedLeadTime = z.infer<typeof LearnedLeadTime>;

/** `GET /for-you-now/settings`, and what the lead-time routes answer. */
export const ForYouNowSettings = z.object({
  leadTime: EffectiveLeadTime,
  /** Whether this Machine records interactions and offers learned lead times. */
  learning: z.boolean(),
  /** A learned lead time waiting for review on this Machine, or null. */
  learned: LearnedLeadTime.nullable(),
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
