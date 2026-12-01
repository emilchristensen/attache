import { LEAD_TIME_MAX_MINUTES, LEAD_TIME_MIN_MINUTES, type EffectiveLeadTime } from "@attache/contracts";

/** What is wrong with the minutes typed into the lead time field, or null when the service will take them. */
export function leadTimeProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return "Enter the minutes before a meeting.";
  // Digits only: a number input still hands over "1e2" or "12.5", which are not whole minutes as the owner wrote them.
  const minutes = /^\d{1,3}$/.test(t) ? Number(t) : NaN;
  if (!(minutes >= LEAD_TIME_MIN_MINUTES && minutes <= LEAD_TIME_MAX_MINUTES)) return `Enter whole minutes from ${LEAD_TIME_MIN_MINUTES} to ${LEAD_TIME_MAX_MINUTES}.`;
  return null;
}

/** Where the lead time in force comes from, as Settings names it: Default, Set by you, or Learned on a date. */
export function leadTimeSourceText(lead: EffectiveLeadTime, timeZone: string): string {
  if (lead.source === "default") return "Default";
  if (lead.source === "set") return "Set by you";
  const day = lead.updatedAt ? new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(Date.parse(lead.updatedAt)) : null;
  return day ? `Learned on ${day}` : "Learned";
}
