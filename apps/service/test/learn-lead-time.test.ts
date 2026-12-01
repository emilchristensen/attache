import { describe, expect, it } from "vitest";
import type { HeadsUpInteraction, LeadTimeSource } from "@attache/contracts";
import { contradicts, learnLeadTime, type LearnLeadTimeInput, type NoOfferReason } from "../src/for-you-now/learn-lead-time.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Friday 27 November 2026, noon UTC. */
const NOW = Date.parse("2026-11-27T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

let seq = 0;
const hex = (n: number) => n.toString(16).padStart(32, "0");

/** The owner started prep `lead` minutes before a meeting that started `ago` before now. */
function started(ago: number, lead: number, extra: Partial<HeadsUpInteraction> = {}): HeadsUpInteraction {
  const start = NOW - ago;
  return {
    occurrenceId: hex(++seq),
    itemKey: `gcal:event-${seq}`,
    reason: "meeting-prep",
    event: "started",
    at: iso(start - lead * MINUTE),
    visibleMs: null,
    about: iso(start),
    endsAt: iso(start + 30 * MINUTE),
    inForYouNow: true,
    ...extra,
  };
}

/** A meeting prep entry snoozed `ago` before now, in For you now or not. */
function snoozed(ago: number, inForYouNow: boolean): HeadsUpInteraction {
  return { ...started(ago - 60 * MINUTE, 10), event: "snoozed", at: iso(NOW - ago), inForYouNow };
}

/** Prep started for three meetings on three days this week, each `leads[i]` minutes before. */
const week = (leads: number[]) => leads.map((lead, i) => started((i + 1) * DAY, lead));

function learn(history: HeadsUpInteraction[], over: Partial<LearnLeadTimeInput> & { minutes?: number; source?: LeadTimeSource } = {}) {
  const { minutes = 15, source = "default", ...rest } = over;
  return learnLeadTime({ history, now: NOW, lead: { minutes, source }, handChanges: [], rejections: [], ...rest });
}
const offered = (history: HeadsUpInteraction[], over: Parameters<typeof learn>[1] = {}) => learn(history, over).offer?.minutes ?? null;
/** Why the rule offers nothing, or null when it offers something. */
const why = (history: HeadsUpInteraction[], over: Parameters<typeof learn>[1] = {}) => {
  const outcome = learn(history, over);
  return outcome.offer ? null : outcome.why;
};

describe("learning the meeting prep lead time", () => {
  it("offers the median of three consistent early opens, with the observations as evidence", () => {
    const history = week([28, 31, 30]);
    expect(learn(history).offer).toEqual({
      minutes: 30,
      evidence: [...history].reverse().map((e) => ({ meetingStart: e.about, openedAt: e.at, leadMinutes: Math.round((Date.parse(e.about!) - Date.parse(e.at)) / MINUTE) })),
    });
    expect(learn(history).offer!.evidence.map((o) => o.leadMinutes)).toEqual([30, 31, 28]);
  });

  it.each([
    ["two meetings", [30, 30], null],
    ["three meetings", [30, 30, 30], 30],
    ["four meetings", [30, 30, 30, 30], 30],
  ])("needs at least three observations: %s", (_, leads, expected) => {
    expect(offered(week(leads))).toBe(expected);
  });

  it("counts each meeting once, however often its prep was started", () => {
    const [a, b] = week([30, 30]);
    const again = { ...a!, at: iso(Date.parse(a!.at) + MINUTE) };
    expect(offered([a!, again, b!])).toBeNull();
  });

  it.each([
    ["exactly seven days ago", 0, 30],
    ["a minute more than seven days ago", 1, null],
  ])("looks back seven days: the oldest open %s", (_, extraMinutes, expected) => {
    const oldest = started(7 * DAY - 30 * MINUTE + extraMinutes * MINUTE, 30);
    expect(oldest.at).toBe(iso(NOW - 7 * DAY - extraMinutes * MINUTE));
    expect(offered([oldest, ...week([30, 30])])).toBe(expected);
  });

  it.each([
    ["4 minutes off the median", [26, 30, 34], 30],
    ["5 minutes off the median", [25, 30, 35], 30],
    ["6 minutes off the median", [24, 30, 35], null],
  ])("needs every observation within 5 minutes of the median: %s", (_, leads, expected) => {
    expect(offered(week(leads))).toBe(expected);
  });

  it.each([
    ["22 minutes rounds down", [22, 22, 22], 20],
    ["23 minutes rounds up", [23, 23, 23], 25],
    ["a median of 22.5 rounds up", [22, 22, 23, 23], 25],
    ["under 5 minutes keeps 5", [2, 2, 3], 5],
    ["over 120 minutes keeps 120", [130, 131, 129], 120],
  ])("rounds to 5 minutes and keeps it within 5 to 120: %s", (_, leads, expected) => {
    expect(offered(week(leads))).toBe(expected);
  });

  it.each([
    ["a change of 4 minutes", 26, null],
    ["a change of 5 minutes", 25, 30],
    ["a change of 6 minutes", 24, 30],
  ])("offers only a change of at least 5 minutes: %s", (_, current, expected) => {
    expect(offered(week([30, 30, 30]), { minutes: current, source: "learned" })).toBe(expected);
  });

  it("offers nothing when the value is already in force", () => {
    expect(offered(week([15, 16, 14]))).toBeNull();
  });

  it("offers in both directions: earlier and later than the lead time in force", () => {
    expect(offered(week([30, 30, 30]), { minutes: 15 })).toBe(30);
    expect(offered(week([5, 6, 4]), { minutes: 15 })).toBe(5);
    expect(offered(week([10, 10, 10]), { minutes: 30, source: "learned" })).toBe(10);
  });

  it("offers nothing while the owner has set the lead time by hand", () => {
    expect(offered(week([30, 30, 30]), { source: "set" })).toBeNull();
  });

  it.each([
    ["just now", 0, null],
    ["exactly seven days ago", 7 * DAY, null],
    ["a minute more than seven days ago", 7 * DAY + MINUTE, 30],
  ])("counts a change set by hand in the seven days as a contradiction: %s", (_, ago, expected) => {
    expect(offered(week([30, 30, 30]), { handChanges: [iso(NOW - ago)] })).toBe(expected);
  });

  it("counts a meeting prep snoozed out of For you now against an earlier lead time", () => {
    expect(offered([...week([30, 30, 30]), snoozed(DAY, true)])).toBeNull();
  });

  it.each([
    ["snoozed from the Inbox before it reached For you now", snoozed(DAY, false), 30],
    ["snoozed more than seven days ago", snoozed(7 * DAY + MINUTE, true), 30],
    ["snoozed exactly seven days ago", snoozed(7 * DAY, true), null],
  ])("does not count a snooze %s", (_, snooze, expected) => {
    expect(offered([...week([30, 30, 30]), snooze])).toBe(expected);
  });

  it("does not count a snooze against a later lead time", () => {
    expect(offered([...week([5, 5, 5]), snoozed(DAY, true)])).toBe(5);
  });

  it("does not count other reasons' snoozes", () => {
    expect(offered([...week([30, 30, 30]), { ...snoozed(DAY, true), reason: "due-today" }])).toBe(30);
  });

  /** Prep opened 30 minutes before meetings five and a half to six and a half days ago, before the rejection. */
  const beforeRejection = () => [6.5, 6, 5.5].map((d) => started(d * DAY, 30));
  const afterRejection = (n: number) => Array.from({ length: n }, (_, i) => started((i + 1) * DAY, 30));

  it("offers a rejected value again only once three observations are newer than the rejection", () => {
    const rejections = [{ minutes: 30, at: iso(NOW - 5 * DAY) }];
    expect(offered(beforeRejection(), { rejections })).toBeNull();
    expect(offered([...beforeRejection(), ...afterRejection(2)], { rejections })).toBeNull();
    expect(offered([...beforeRejection(), ...afterRejection(3)], { rejections })).toBe(30);
  });

  it("does not let a rejection of another value block an offer", () => {
    expect(offered(week([30, 30, 30]), { rejections: [{ minutes: 25, at: iso(NOW - MINUTE) }] })).toBe(30);
  });

  it("reads the latest rejection of the value", () => {
    const rejections = [
      { minutes: 30, at: iso(NOW - 5 * DAY) },
      { minutes: 30, at: iso(NOW - 12 * 60 * MINUTE) },
    ];
    expect(offered([...beforeRejection(), ...afterRejection(3)], { rejections })).toBeNull();
  });

  it("only reads prep opened before its meeting started", () => {
    const late = started(4 * DAY, -2);
    expect(offered([late, ...week([30, 30])])).toBeNull();
  });

  it("only reads meeting prep starts that know their meeting", () => {
    expect(offered([...week([30, 30]), { ...started(4 * DAY, 30), reason: "due-today" }])).toBeNull();
    expect(offered([...week([30, 30]), { ...started(4 * DAY, 30), about: null }])).toBeNull();
    expect(offered([...week([30, 30]), { ...started(4 * DAY, 30), event: "done" }])).toBeNull();
  });

  it.each([
    ["the lead time is set by hand", week([30, 30, 30]), { source: "set" as const }, "set-by-hand", true],
    ["the owner changed it by hand this week", week([30, 30, 30]), { handChanges: [iso(NOW - DAY)] }, "changed-by-hand", true],
    ["prep was snoozed out of For you now", [...week([30, 30, 30]), snoozed(DAY, true)], {}, "snoozed", true],
    ["too few meetings", week([30, 30]), {}, "too-few", false],
    ["scattered opens", week([20, 30, 45]), {}, "scattered", false],
    ["the value is already in force", week([15, 15, 15]), {}, "too-close", false],
    ["the value was rejected", week([30, 30, 30]), { rejections: [{ minutes: 30, at: iso(NOW - MINUTE) }] }, "rejected", false],
  ] satisfies [string, HeadsUpInteraction[], Parameters<typeof learn>[1], NoOfferReason, boolean][])("says why it offers nothing, and whether that contradicts a waiting offer: %s", (_, history, over, expected, contradiction) => {
    expect(why(history, over)).toBe(expected);
    expect(contradicts(expected)).toBe(contradiction);
  });

  it("counts a snooze against the waiting earlier value even once its evidence aged out of the window", () => {
    const aged = [8, 8.5, 9].map((d) => started(d * DAY, 30));
    expect(why(aged, { waiting: 30 })).toBe("too-few");
    expect(why([...aged, snoozed(DAY, true)], { waiting: 30 })).toBe("snoozed");
    // A snooze says nothing against a waiting later lead time.
    expect(why([...aged, snoozed(DAY, true)], { waiting: 5 })).toBe("too-few");
  });
});
