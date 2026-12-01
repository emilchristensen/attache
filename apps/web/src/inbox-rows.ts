import { clockTime, dueDayKey, sameDay, startOfDay, wallTime, type ActionStatus, type AttentionItemView } from "@attache/contracts";

export interface RowTime {
  /** The instant behind the time, for `<time dateTime>`. */
  iso: string;
  /** What the trailing column shows: "08:12", "Yesterday", "Due today", "Overdue". */
  text: string;
  /** The same, in words: "Due on 21 November", "First seen at 08:12". */
  label: string;
}

/** The local calendar day a due value falls on, as days since the epoch: a bare date is that date wherever the owner is. */
function dueDay(dueAt: string, timeZone: string): number {
  return Date.parse(`${dueDayKey(dueAt, timeZone)}T00:00:00Z`) / 86_400_000;
}

function today(now: number, timeZone: string): number {
  const w = wallTime(now, timeZone);
  return Date.UTC(w.year, w.month - 1, w.day) / 86_400_000;
}

const dayMonth = (day: number, month: "short" | "long") => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month }).format(day * 86_400_000);

/** The trailing column: when it is due, if it has a due time, else when Attache first saw it. */
export function rowTime(item: Pick<AttentionItemView, "dueAt" | "firstSeenAt">, now: number, timeZone: string): RowTime {
  if (item.dueAt) {
    const day = dueDay(item.dueAt, timeZone);
    const left = day - today(now, timeZone);
    const iso = item.dueAt;
    if (left < 0) return { iso, text: "Overdue", label: `Overdue since ${dayMonth(day, "long")}` };
    if (left === 0) return { iso, text: "Due today", label: "Due today" };
    if (left === 1) return { iso, text: "Due tomorrow", label: "Due tomorrow" };
    return { iso, text: `Due ${dayMonth(day, "short")}`, label: `Due on ${dayMonth(day, "long")}` };
  }
  const at = Date.parse(item.firstSeenAt);
  const iso = item.firstSeenAt;
  if (sameDay(at, now, timeZone)) return { iso, text: clockTime(at, timeZone), label: `First seen at ${clockTime(at, timeZone)}` };
  if (startOfDay(now, timeZone, -1) === startOfDay(at, timeZone)) return { iso, text: "Yesterday", label: `First seen yesterday at ${clockTime(at, timeZone)}` };
  const local = today(at, timeZone);
  return { iso, text: dayMonth(local, "short"), label: `First seen on ${dayMonth(local, "long")}` };
}

const DRAFT_TAG: Readonly<Partial<Record<ActionStatus, string>>> = { draft: "Draft waiting", approved: "Draft approved", revoked: "Approval ended", executing: "Sending" };

/** The tag naming the state of the Draft that still stands for an item (one in `OPEN_ACTION_STATUSES`), else null. */
export function draftTag(status: ActionStatus | null): string | null {
  return status ? (DRAFT_TAG[status] ?? null) : null;
}

/** When Snooze can bring an item back: in an hour, tomorrow at 09:00, next Monday at 09:00, in the browser's local time. */
export function snoozeChoices(now: Date): Array<{ label: string; iso: string }> {
  const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9, 0);
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { label: "1 hour", iso: new Date(now.getTime() + 3_600_000).toISOString() },
    { label: "Tomorrow 09:00", iso: at(1).toISOString() },
    { label: "Next Monday", iso: at(toMonday).toISOString() },
  ];
}

/** When a snooze ends, against `now`: "11:30" today, "tomorrow 09:00", or "23 Nov 09:00". */
export function untilText(iso: string, now: number, timeZone: string): string {
  const at = Date.parse(iso);
  const clock = clockTime(at, timeZone);
  if (sameDay(at, now, timeZone)) return clock;
  if (startOfDay(now, timeZone, 1) === startOfDay(at, timeZone)) return `tomorrow ${clock}`;
  return `${dayMonth(today(at, timeZone), "short")} ${clock}`;
}

/** "at 14:00" today, "tomorrow at 14:00" on the next local day: a time still to come within a day or so. */
function comingTime(at: number, now: number, timeZone: string): string {
  const time = clockTime(at, timeZone);
  return sameDay(at, now, timeZone) ? `at ${time}` : startOfDay(now, timeZone, 1) === startOfDay(at, timeZone) ? `tomorrow at ${time}` : `on ${dayMonth(today(at, timeZone), "long")} at ${time}`;
}

/**
 * Why a row is here and, where it leaves by itself, when. Meeting prep says it for the meeting's phase now (the
 * service wrote its reason when it raised the item): before the start, when it starts; during, that it runs; both
 * that it leaves the Inbox at the scheduled end. Every other row says the service's words.
 */
export function rowWhy(item: Pick<AttentionItemView, "kind" | "why" | "meeting">, now: number, timeZone: string): string | null {
  if (item.kind !== "meeting_prep" || !item.meeting) return item.why;
  const start = Date.parse(item.meeting.start);
  const leaves = `It leaves the Inbox when it ends ${comingTime(Date.parse(item.meeting.end), now, timeZone)}.`;
  return now < start ? `A meeting with other people starts ${comingTime(start, now, timeZone)}. ${leaves}` : `A meeting with other people, in progress. ${leaves}`;
}
