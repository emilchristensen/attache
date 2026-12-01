import { dayKey, type LeadTimeObservation } from "@attache/contracts";

const DAY_MS = 24 * 60 * 60 * 1000;
const COUNT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** "a", "a and b", "a, b and c". */
const listed = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/** Whole calendar days from `at` to `now` in `timeZone`. */
function daysAgo(at: number, now: number, timeZone: string): number {
  const utcDay = (t: number) => Date.parse(`${dayKey(t, timeZone)}T00:00:00Z`);
  return Math.round((utcDay(now) - utcDay(at)) / DAY_MS);
}

/** Since when, from the first meeting's day: "today", "since yesterday", "since Monday", or "since 19 Nov" a week or more back. */
function since(at: number, now: number, timeZone: string): string {
  const days = daysAgo(at, now, timeZone);
  if (days <= 0) return "today";
  if (days === 1) return "since yesterday";
  if (days < 7) return `since ${new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long" }).format(at)}`;
  return `since ${new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(at)}`;
}

/**
 * What a learned lead time was learned from, in the owner's words: "You opened prep 28, 31 and 30 minutes before three
 * meetings since Monday." Leads in meeting order, days in the viewer's zone; never a title or an attendee.
 */
export function evidenceSummary(evidence: readonly LeadTimeObservation[], now: number, timeZone: string): string {
  const ordered = [...evidence].sort((a, b) => Date.parse(a.meetingStart) - Date.parse(b.meetingStart));
  const n = ordered.length;
  const count = `${COUNT_WORDS[n] ?? String(n)} ${n === 1 ? "meeting" : "meetings"}`;
  const first = Date.parse(ordered[0]?.meetingStart ?? new Date(now).toISOString());
  return `You opened prep ${listed(ordered.map((o) => String(o.leadMinutes)))} minutes before ${count} ${since(first, now, timeZone)}.`;
}
