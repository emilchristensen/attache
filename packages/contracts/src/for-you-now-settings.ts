/**
 * For you now's part of Settings (`GET /for-you-now/settings`): the meeting prep lead time and where it comes from,
 * whether this Machine learns the owner's timing, and a learned lead time waiting for review.
 */
import { z } from "zod";

export const LEAD_TIME_SOURCES = ["default", "set", "learned"] as const;
export type LeadTimeSource = (typeof LEAD_TIME_SOURCES)[number];

export interface ForYouNowLeadTime {
  /** Whole minutes before a meeting its prep joins For you now. */
  minutes: number;
  /** The default, set by the owner, or a learned lead time the owner approved. */
  source: LeadTimeSource;
  /** When it was set or approved (ISO 8601); null for the default. */
  updatedAt: string | null;
}

export interface ForYouNowSettings {
  leadTime: ForYouNowLeadTime;
  /** Whether this Machine records its interaction history (the Learn my timing switch). */
  learning: boolean;
  /** A learned lead time waiting for review; none yet. */
  learned: null;
}

/** `PUT /for-you-now/learning`: switch Learn my timing on this Machine. */
export const ForYouNowLearningInput = z.object({ on: z.boolean() });
export type ForYouNowLearningInput = z.infer<typeof ForYouNowLearningInput>;

/** What `DELETE /for-you-now/interactions` answers: how many events Clear history removed. */
export interface ClearedInteractionHistory {
  removed: number;
}
