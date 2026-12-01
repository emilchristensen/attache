import { DAY_MS, LEAD_TIME_MAX_MINUTES, LEAD_TIME_MIN_MINUTES, MEETING_PREP_REASON, MINUTE_MS, type HeadsUpInteraction, type LeadTimeObservation, type LeadTimeSource } from "@attache/contracts";

/** The fewest meetings, each a different one, whose prep agrees before a lead time is offered. */
export const LEARN_MIN_OBSERVATIONS = 3;
/** How far back the evidence and its contradictions are read, in days. */
export const LEARN_WINDOW_DAYS = 7;
/** How far, in minutes, every observation may lie from their median. */
export const LEARN_AGREEMENT_MINUTES = 5;
/** The step an offered lead time is rounded to, in minutes. */
export const LEARN_ROUND_MINUTES = 5;
/** The smallest change from the lead time in force worth offering, in minutes. */
export const LEARN_MIN_CHANGE_MINUTES = 5;


/** A learned lead time the owner rejected on this Machine. */
export interface LeadTimeRejection {
  minutes: number;
  /** ISO 8601. */
  at: string;
}

export interface LearnLeadTimeInput {
  /** This Machine's interaction history, in any order. */
  history: readonly HeadsUpInteraction[];
  now: Date | number;
  /** The lead time in force and where it comes from. */
  lead: { minutes: number; source: LeadTimeSource };
  /** When the owner set or reset the lead time by hand on this Machine (ISO 8601). */
  handChanges: readonly string[];
  rejections: readonly LeadTimeRejection[];
  /** The minutes of the offer waiting for review, if any: a snooze contradicts it even once its evidence aged. */
  waiting?: number | null;
}

/** What the rule offers: one lead time and the meetings it comes from, oldest first. */
export interface LearnedLeadTimeOffer {
  minutes: number;
  evidence: LeadTimeObservation[];
}

/** Why the rule offers nothing. */
export type NoOfferReason = "set-by-hand" | "changed-by-hand" | "snoozed" | "too-few" | "scattered" | "too-close" | "rejected";

/** What the rule found: one lead time to offer, or why there is none. */
export type LearnLeadTimeOutcome = { offer: LearnedLeadTimeOffer } | { offer: null; why: NoOfferReason };

const CONTRADICTIONS: ReadonlySet<NoOfferReason> = new Set(["set-by-hand", "changed-by-hand", "snoozed"]);

/**
 * Whether the owner did something that contradicts learning (a hand change, or a snooze against an earlier value),
 * so a waiting offer goes; otherwise, as when its evidence only aged out of the window, a waiting offer stays.
 */
export const contradicts = (why: NoOfferReason): boolean => CONTRADICTIONS.has(why);

/**
 * The meetings whose prep the owner started before they began, one per meeting (its first start), oldest meeting
 * first. Prep started at or after the start says nothing about a lead time.
 */
function observations(history: readonly HeadsUpInteraction[], since: number): LeadTimeObservation[] {
  const first = new Map<string, LeadTimeObservation>();
  for (const e of history) {
    if (e.event !== "started" || e.reason !== MEETING_PREP_REASON || !e.about) continue;
    const opened = Date.parse(e.at);
    const leadMinutes = Math.round((Date.parse(e.about) - opened) / MINUTE_MS);
    if (opened < since || leadMinutes < 1) continue;
    const seen = first.get(e.occurrenceId);
    if (!seen || opened < Date.parse(seen.openedAt)) first.set(e.occurrenceId, { meetingStart: e.about, openedAt: e.at, leadMinutes });
  }
  return [...first.values()].sort((a, b) => Date.parse(a.meetingStart) - Date.parse(b.meetingStart));
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const toStep = (minutes: number) => Math.min(LEAD_TIME_MAX_MINUTES, Math.max(LEAD_TIME_MIN_MINUTES, Math.round(minutes / LEARN_ROUND_MINUTES) * LEARN_ROUND_MINUTES));

/** Whether a meeting prep entry was snoozed out of For you now since `since`: the owner put it off once it showed. */
const snoozedOutOfForYouNow = (history: readonly HeadsUpInteraction[], since: number) =>
  history.some((e) => e.event === "snoozed" && e.reason === MEETING_PREP_REASON && e.inForYouNow === true && Date.parse(e.at) >= since);

/** A rejected value comes back only once enough of the evidence came after its latest rejection. */
function stillRejected(minutes: number, evidence: readonly LeadTimeObservation[], rejections: readonly LeadTimeRejection[]): boolean {
  const latest = Math.max(...rejections.filter((r) => r.minutes === minutes).map((r) => Date.parse(r.at)));
  if (latest === -Infinity) return false;
  return evidence.filter((o) => Date.parse(o.openedAt) > latest).length < LEARN_MIN_OBSERVATIONS;
}

/**
 * The learning rule for the meeting prep lead time: pure, from this Machine's interaction history, the clock, the
 * lead time in force, hand changes, rejections and the offer waiting. Returns one lead time to offer with its
 * evidence, or why there is none. Every limit is a named constant above; each window is inclusive (an event exactly
 * seven days old counts).
 */
export function learnLeadTime(input: LearnLeadTimeInput): LearnLeadTimeOutcome {
  const { history, lead, handChanges, rejections, waiting } = input;
  const none = (why: NoOfferReason): LearnLeadTimeOutcome => ({ offer: null, why });
  if (lead.source === "set") return none("set-by-hand");
  const since = new Date(input.now).getTime() - LEARN_WINDOW_DAYS * DAY_MS;
  if (handChanges.some((at) => Date.parse(at) >= since)) return none("changed-by-hand");
  const snoozed = snoozedOutOfForYouNow(history, since);
  if (snoozed && waiting != null && waiting > lead.minutes) return none("snoozed");
  const evidence = observations(history, since);
  if (evidence.length < LEARN_MIN_OBSERVATIONS) return none("too-few");
  const middle = median(evidence.map((o) => o.leadMinutes));
  if (evidence.some((o) => Math.abs(o.leadMinutes - middle) > LEARN_AGREEMENT_MINUTES)) return none("scattered");
  const minutes = toStep(middle);
  if (Math.abs(minutes - lead.minutes) < LEARN_MIN_CHANGE_MINUTES) return none("too-close");
  if (minutes > lead.minutes && snoozed) return none("snoozed");
  if (stillRejected(minutes, evidence, rejections)) return none("rejected");
  return { offer: { minutes, evidence } };
}
