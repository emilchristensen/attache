/**
 * For you now: the short list of open Inbox items the owner should act on now, each with its reason (its Heads-up).
 * One registry of reasons (`REASONS`), most urgent first, says for each when it applies to an item, what it says,
 * what instant it is about and when it ends: an item leaves once no reason applies. Meeting prep is listed only for
 * its meeting, so opening the prep takes it off. An item with several reasons appears once, under its most urgent
 * one; within a reason, items keep the Inbox's service order.
 *
 * Shared, so the service and the Dashboard can never disagree: the Dashboard runs it on what it has read, and the
 * service can run the same rules for any client. Pure: the clock, the time zone, the latest Daily Briefing and the
 * meeting prep lead time come in as input, so every rule is a table test against a fixed clock
 * (`packages/contracts/test/for-you-now.test.ts`).
 */
import type { AttentionItemView, BriefingView } from "./attention.ts";
import { headsUpOccurrenceId } from "./heads-up-occurrence.ts";
import { rowContext, rowText } from "./inbox-row-text.ts";
import { plural } from "./wording.ts";
import { clockTime, dayKey, dueDayKey, HOUR_MS, isDateOnly, isWeekend, MINUTE_MS, startOfDay, utcInstant as utc } from "./zoned-time.ts";

/** Meeting prep is in For you now from this long before its meeting starts, unless the input names another lead time. */
export const DEFAULT_MEETING_PREP_LEAD_MS = 15 * MINUTE_MS;
/** A reply is nearly late once the other person has waited this much working time (Saturday and Sunday not counted). */
export const REPLY_WORKING_DAY_MS = 24 * HOUR_MS;
/** Any item is nearly late from this long before its due time. */
export const REPLY_DUE_SOON_MS = 2 * HOUR_MS;
/** At most this many entries show; the rest stay in the Priority view's Everything else, uncounted. */
export const FOR_YOU_NOW_LIMIT = 5;

export type ForYouNowReason = "meeting-prep" | "reply-nearly-late" | "due-today" | "picked-this-morning";
/** The reason meeting prep is in For you now: the one the lead time and its learning are about. */
export const MEETING_PREP_REASON = "meeting-prep" satisfies ForYouNowReason;

export interface ForYouNowEntry {
  item: AttentionItemView;
  reason: ForYouNowReason;
  /** What the reason says, in place of the row's source line; null for an entry held after its reason ended. */
  reasonText: string | null;
  /** The Heads-up occurrence (`headsUpOccurrenceId`): the same for this item, reason and instant on every Machine. */
  occurrenceId: string;
  /** When the reason ends by itself (ISO 8601 in UTC), or null when only a decision ends it. */
  endsAt: string | null;
}

export interface ForYouNowInput {
  items: readonly AttentionItemView[];
  /** The latest Daily Briefing; its top picks count only on the day it was written. */
  briefing: BriefingView | null;
  now: number;
  timeZone: string;
  /** How long before its meeting meeting prep comes in, in milliseconds; `DEFAULT_MEETING_PREP_LEAD_MS` when left out. */
  meetingPrepLeadMs?: number;
}

export interface ForYouNowResult {
  entries: ForYouNowEntry[];
  /** The one quiet line when no reason applies, else null. */
  quiet: string | null;
  /** The meeting prep lead time the list was worked out with, in milliseconds. */
  meetingPrepLeadMs: number;
}

interface Context {
  briefing: BriefingView | null;
  now: number;
  timeZone: string;
  meetingPrepLeadMs: number;
}

interface Reason {
  id: ForYouNowReason;
  applies: (item: AttentionItemView, ctx: Context) => boolean;
  text: (item: AttentionItemView, ctx: Context) => string;
  /** The instant the reason is about, for its occurrence id: an ISO instant in UTC, or a bare date for a day. */
  about: (item: AttentionItemView, ctx: Context) => string;
  /** When the reason ends by itself, as an instant; null when only a decision ends it. */
  endsAt: (item: AttentionItemView, ctx: Context) => number | null;
}

const REPLY_KINDS: ReadonlySet<string> = new Set(["pending_reply", "mention"]);
/** Any four calendar days hold at least one working day, so a wait that long needs no counting. */
const DAYS_HOLDING_A_WORKING_DAY = 4;

/** Whether the working time (Monday to Friday, in `timeZone`) between two instants reaches one working day. */
function waitedWorkingDay(from: number, to: number, timeZone: string): boolean {
  if (to >= startOfDay(from, timeZone, DAYS_HOLDING_A_WORKING_DAY)) return true;
  const days = Array.from({ length: DAYS_HOLDING_A_WORKING_DAY }, (_, n) => ({ start: Math.max(from, startOfDay(from, timeZone, n)), end: Math.min(to, startOfDay(from, timeZone, n + 1)) }));
  const worked = days.filter((d) => d.end > d.start && !isWeekend(d.start, timeZone)).reduce((sum, d) => sum + d.end - d.start, 0);
  return worked >= REPLY_WORKING_DAY_MS;
}

/** Within 2 hours of a due time. A bare due date has no time of day, so it is never due soon: Due today covers it. */
const dueSoon = (item: AttentionItemView, now: number) => {
  const due = item.dueAt && !isDateOnly(item.dueAt) ? Date.parse(item.dueAt) : NaN;
  return due >= now && due <= now + REPLY_DUE_SOON_MS;
};

/** "Due in 45 min", "Due in 2 hours". */
function dueInText(due: number, now: number): string {
  const minutes = Math.ceil((due - now) / MINUTE_MS);
  return minutes < HOUR_MS / MINUTE_MS ? `Due in ${minutes} min` : `Due in ${plural(Math.round((due - now) / HOUR_MS), "hour")}`;
}

/** Whether meeting prep's lead time has begun for an item. */
const prepLeadBegun = (item: AttentionItemView, { now, meetingPrepLeadMs }: Context) => now >= Date.parse(item.meeting!.start) - meetingPrepLeadMs;

/** Midnight after the day `now` falls on, where a day-long reason ends. */
const endOfToday = (_: AttentionItemView, { now, timeZone }: Context) => startOfDay(now, timeZone, 1);

/** The registry, most urgent first. */
export const REASONS: readonly Reason[] = [
  {
    id: MEETING_PREP_REASON,
    applies: (item, ctx) => item.kind === "meeting_prep" && !!item.meeting && !item.startedAt && prepLeadBegun(item, ctx) && ctx.now < Date.parse(item.meeting.end),
    text: (item, { now }) => {
      const minutes = Math.ceil((Date.parse(item.meeting!.start) - now) / MINUTE_MS);
      return minutes > 0 ? `Starts in ${minutes} min, prep not read` : "Meeting started, prep not read";
    },
    about: (item) => utc(item.meeting!.start),
    endsAt: (item) => Date.parse(item.meeting!.end),
  },
  {
    id: "reply-nearly-late",
    applies: (item, { now, timeZone }) => item.kind !== "meeting_prep" && (dueSoon(item, now) || (REPLY_KINDS.has(item.kind) && waitedWorkingDay(Date.parse(item.firstSeenAt), now, timeZone))),
    text: (item, { now, timeZone }) => {
      if (dueSoon(item, now)) return dueInText(Date.parse(item.dueAt!), now);
      const since = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long" }).format(Date.parse(item.firstSeenAt));
      const who = rowContext(item);
      return who ? `${who} has waited since ${since}` : `Waiting since ${since}`;
    },
    // Nearly late by its due time is about that time; nearly late by waiting is about when the wait began.
    about: (item, { now }) => utc(dueSoon(item, now) ? item.dueAt! : item.firstSeenAt),
    endsAt: (item, { now }) => (dueSoon(item, now) ? Date.parse(item.dueAt!) : null),
  },
  {
    id: "due-today",
    applies: (item, { now, timeZone }) => item.kind !== "meeting_prep" && !!item.dueAt && dueDayKey(item.dueAt, timeZone) === dayKey(now, timeZone),
    text: () => "Due today",
    about: (item) => (isDateOnly(item.dueAt!) ? item.dueAt! : utc(item.dueAt!)),
    endsAt: endOfToday,
  },
  {
    id: "picked-this-morning",
    applies: (item, { briefing, now, timeZone }) => item.kind !== "meeting_prep" && briefing?.kind === "daily" && dayKey(Date.parse(briefing.createdAt), timeZone) === dayKey(now, timeZone) && (briefing.priorityPicks ?? briefing.topPicks).includes(item.id),
    text: () => "Picked in today’s Daily Briefing",
    // The briefing's date, so a briefing written again the same day, or on another Machine, is the same occurrence.
    about: (_, { briefing, timeZone }) => dayKey(Date.parse(briefing!.createdAt), timeZone),
    endsAt: endOfToday,
  },
];

/** The occurrence of `reason` for `item`: its id, the instant it is about and when it ends (ISO, or null). */
function occurrence(reason: Reason, item: AttentionItemView, ctx: Context): { occurrenceId: string; about: string; endsAt: string | null } {
  const about = reason.about(item, ctx);
  const endsAt = reason.endsAt(item, ctx);
  return { occurrenceId: headsUpOccurrenceId({ itemKey: item.key, reason: reason.id, about }), about, endsAt: endsAt === null ? null : new Date(endsAt).toISOString() };
}

function entryFor(item: AttentionItemView, ctx: Context): ForYouNowEntry | null {
  if (item.state !== "open") return null;
  const reason = REASONS.find((r) => r.applies(item, ctx));
  if (!reason) return null;
  const { occurrenceId, endsAt } = occurrence(reason, item, ctx);
  return { item, reason: reason.id, reasonText: reason.text(item, ctx), occurrenceId, endsAt };
}

/** A meeting prep item's Heads-up occurrence, as For you now names it, and whether it was in For you now's window. */
export interface MeetingPrepOccurrence {
  occurrenceId: string;
  /** The meeting's start (UTC ISO). */
  about: string;
  /** The meeting's end (UTC ISO). */
  endsAt: string;
  /** Whether For you now shows it at `now`: open, prep not read, the lead time begun and the meeting not ended. */
  inWindow: boolean;
}

/**
 * The meeting prep occurrence of an item with a meeting, from the same registry entry For you now draws with, so an
 * occurrence a decision records is the one the Dashboard showed, whether or not For you now shows it.
 */
export function meetingPrepOccurrence(item: AttentionItemView, { now, meetingPrepLeadMs }: { now: number; meetingPrepLeadMs: number }): MeetingPrepOccurrence {
  if (!item.meeting) throw new RangeError(`Item ${item.key} has no meeting.`);
  const reason = REASONS.find((r) => r.id === MEETING_PREP_REASON)!;
  const ctx: Context = { briefing: null, now, timeZone: "UTC", meetingPrepLeadMs };
  const { occurrenceId, about, endsAt } = occurrence(reason, item, ctx);
  return { occurrenceId, about, endsAt: endsAt!, inWindow: item.state === "open" && reason.applies(item, ctx) };
}

/** "Next: prep for Pilot handover at 13:45", or "tomorrow at 09:00"; null when no meeting prep is ahead. */
function nextPrep(items: readonly AttentionItemView[], ctx: Context): string | null {
  const { now, timeZone } = ctx;
  const next = items
    .filter((item) => item.state === "open" && item.kind === "meeting_prep" && item.meeting && !item.startedAt && !prepLeadBegun(item, ctx))
    .map((item) => ({ item, at: Date.parse(item.meeting!.start) }))
    .toSorted((a, b) => a.at - b.at)[0];
  if (!next) return null;
  const day = dayKey(next.at, timeZone) === dayKey(now, timeZone) ? "" : "tomorrow ";
  return `Next: prep for ${rowText(next.item).subject} ${day}at ${clockTime(next.at, timeZone)}`;
}

export function curateForYouNow({ items, briefing, now, timeZone, meetingPrepLeadMs = DEFAULT_MEETING_PREP_LEAD_MS }: ForYouNowInput): ForYouNowResult {
  if (!Number.isFinite(meetingPrepLeadMs) || meetingPrepLeadMs < 0) throw new RangeError(`The meeting prep lead time must be a finite number of milliseconds, 0 or more; got ${meetingPrepLeadMs}.`);
  const ctx: Context = { briefing, now, timeZone, meetingPrepLeadMs };
  const rank = (e: ForYouNowEntry) => REASONS.findIndex((r) => r.id === e.reason);
  // `toSorted` is stable, so within a reason the Inbox's service order stands.
  const entries = items
    .flatMap((item) => entryFor(item, ctx) ?? [])
    .toSorted((a, b) => rank(a) - rank(b))
    .slice(0, FOR_YOU_NOW_LIMIT);
  const quiet = entries.length ? null : ["Nothing right now.", nextPrep(items, ctx)].filter(Boolean).join(" ");
  return { entries, quiet, meetingPrepLeadMs };
}

/** The Inbox's two sections in the Priority view. */
export interface PrioritySections<E, T> {
  /** For you now's entries, as given. */
  forYouNow: E[];
  /** The open items For you now does not hold, in the order they came in. */
  everythingElse: T[];
}

/**
 * The Priority view's split: For you now on top, then Everything else, the open items whose ids are not in For you
 * now, in the view's order, so the two sections list each open item once. Run alike on the service's answer and on the
 * Dashboard's own, and on entries held still under the pointer: an entry whose item has left the open list keeps its
 * place in For you now and is in neither list twice.
 */
export function splitPriority<E extends { item: { id: string } }, T extends { id: string }>(entries: readonly E[], items: readonly T[]): PrioritySections<E, T> {
  const listed = new Set(entries.map((e) => e.item.id));
  return { forYouNow: [...entries], everythingElse: items.filter((i) => !listed.has(i.id)) };
}
