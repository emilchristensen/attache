import { z } from "zod";
import { DEFAULT_LEAD_TIME_MINUTES, LeadTimeMinutes, LeadTimeObservation, MINUTE_MS, type EffectiveLeadTime } from "@attache/contracts";
import { preferencePath, type PreferenceStore } from "./store.ts";

/** The meeting prep lead time Preference: `preferences/meeting-prep-lead-time.json`. */
export const MEETING_PREP_LEAD_TIME = "meeting-prep-lead-time";

/** Whether `rel` (a Brain-relative path with forward slashes) is the lead time Preference's file. */
export const isLeadTimePath = (rel: string): boolean => rel === preferencePath(MEETING_PREP_LEAD_TIME);

/**
 * What the file holds besides its stamp: the minutes, and whether the owner set them by hand or approved a learned
 * value, with the observations it was learned from when learned (zone-free, so each Machine words them in its own
 * zone). No file means the default.
 */
export const LeadTimePreference = z.object({
  minutes: LeadTimeMinutes,
  source: z.enum(["set", "learned"]),
  learnedFrom: z.array(LeadTimeObservation).min(1).optional(),
});
export type LeadTimePreference = z.infer<typeof LeadTimePreference>;

/** The lead time in force: the Preference when there is one that reads, else the default. Read fresh on every call. */
export function effectiveLeadTime(store: PreferenceStore): EffectiveLeadTime {
  const saved = store.read(MEETING_PREP_LEAD_TIME, LeadTimePreference);
  if (!saved) return { minutes: DEFAULT_LEAD_TIME_MINUTES, source: "default", updatedAt: null };
  const learned = saved.source === "learned" && saved.learnedFrom ? { learnedFrom: saved.learnedFrom } : {};
  return { minutes: saved.minutes, source: saved.source, updatedAt: saved.updatedAt, ...learned };
}

export const leadTimeMs = (lead: EffectiveLeadTime): number => lead.minutes * MINUTE_MS;

/** Save the lead time whole: by hand (`set`), or a learned value the owner approved with its evidence (#117). */
export function saveLeadTime(store: PreferenceStore, value: LeadTimePreference): void {
  store.write(MEETING_PREP_LEAD_TIME, LeadTimePreference.parse(value));
}

/** Reset: delete the Preference, so the default applies on every Machine once it replicates. */
export function resetLeadTime(store: PreferenceStore): void {
  store.remove(MEETING_PREP_LEAD_TIME);
}
