import { z } from "zod";
import { DEFAULT_LEAD_TIME_MINUTES, LeadTimeMinutes, MINUTE_MS, type EffectiveLeadTime } from "@attache/contracts";
import type { PreferenceStore } from "./store.ts";

/** The meeting prep lead time Preference: `preferences/meeting-prep-lead-time.json`. */
export const MEETING_PREP_LEAD_TIME = "meeting-prep-lead-time";

/**
 * What the file holds besides its stamp: the minutes, and whether the owner set them by hand or approved a learned
 * value, with the evidence summary when learned. No file means the default.
 */
export const LeadTimePreference = z.object({
  minutes: LeadTimeMinutes,
  source: z.enum(["set", "learned"]),
  learnedFrom: z.string().min(1).optional(),
});
export type LeadTimePreference = z.infer<typeof LeadTimePreference>;

/** The lead time in force: the Preference when there is one that reads, else the default. Read fresh on every call. */
export function effectiveLeadTime(store: PreferenceStore): EffectiveLeadTime {
  const saved = store.read(MEETING_PREP_LEAD_TIME, LeadTimePreference);
  if (!saved) return { minutes: DEFAULT_LEAD_TIME_MINUTES, source: "default", updatedAt: null };
  return { minutes: saved.minutes, source: saved.source, updatedAt: saved.updatedAt };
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
