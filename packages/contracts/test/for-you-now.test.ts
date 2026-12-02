import { describe, expect, it } from "vitest";
import { DEFAULT_MEETING_PREP_LEAD_MS, forYouNowAnswer, headsUpOccurrenceId, splitPriority, meetingPrepOccurrence, FOR_YOU_NOW_LIMIT, REPLY_DUE_SOON_MS, REPLY_WORKING_DAY_MS, type AttentionItemView, type BriefingView } from "@attache/contracts";
import { briefing, CPH, decide, item, NOW, prep } from "./fixtures/for-you-now.ts";

describe("For you now reasons", () => {
  it("applies and ends meeting prep at the named 15-minute window, unless prep was started", () => {
    expect(DEFAULT_MEETING_PREP_LEAD_MS).toBe(15 * 60_000);
    expect(decide([prep("near")]).entries.map((e) => [e.item.id, e.reason])).toEqual([["near", "meeting-prep"]]);
    expect(decide([prep("far", "2026-11-18T09:16:00Z")]).entries).toEqual([]);
    expect(decide([prep("started", undefined, { startedAt: "2026-11-18T08:50:00Z" })], { briefing: briefing(["started"]) }).entries).toEqual([]);
    expect(decide([prep("ended", "2026-11-18T08:30:00Z", { meeting: { start: "2026-11-18T08:30:00Z", end: "2026-11-18T09:00:00Z", meetLink: null, attendees: [] } })]).entries).toEqual([]);
  });

  it("applies and ends nearly-late replies by working days or due time", () => {
    expect(REPLY_WORKING_DAY_MS).toBe(24 * 60 * 60_000);
    expect(REPLY_DUE_SOON_MS).toBe(2 * 60 * 60_000);
    expect(decide([item("waited", { firstSeenAt: "2026-11-17T09:00:00Z" })]).entries[0]?.reason).toBe("reply-nearly-late");
    expect(decide([item("due", { dueAt: "2026-11-18T10:30:00Z" })]).entries[0]?.reason).toBe("reply-nearly-late");
    expect(decide([item("fresh", { firstSeenAt: "2026-11-17T09:00:01Z" })]).entries).toEqual([]);
    expect(decide([item("done", { firstSeenAt: "2026-11-17T08:00:00Z", state: "resolved" })]).entries).toEqual([]);
  });

  it("counts only Monday-Friday toward one working day across a weekend", () => {
    const monday = Date.parse("2026-11-23T09:00:00Z");
    expect(decide([item("weekend", { firstSeenAt: "2026-11-20T09:00:00Z" })], { now: monday }).entries[0]?.reason).toBe("reply-nearly-late");
    expect(decide([item("weekend-short", { firstSeenAt: "2026-11-20T09:00:01Z" })], { now: monday }).entries).toEqual([]);
    expect(decide([item("friday-partial", { firstSeenAt: "2026-11-20T15:00:00Z" })], { now: monday }).entries).toEqual([]);
  });

  it("uses the browser time zone for due today and its end", () => {
    const due = item("deadline", { kind: "deadline", dueAt: "2026-11-18T20:30:00Z" });
    expect(decide([due], { now: Date.parse("2026-11-18T09:00:00Z"), timeZone: CPH }).entries[0]?.reason).toBe("due-today");
    expect(decide([due], { now: Date.parse("2026-11-18T21:00:00Z"), timeZone: "America/New_York" }).entries[0]?.reason).toBe("due-today");
    expect(decide([due], { now: Date.parse("2026-11-19T00:00:00Z"), timeZone: CPH }).entries).toEqual([]);
  });

  it("applies a daily briefing pick while it remains open and the briefing is today's latest", () => {
    const picked = item("picked");
    expect(decide([picked], { briefing: briefing([picked.id]) }).entries[0]?.reason).toBe("picked-this-morning");
    // A Daily Briefing prepared in the afternoon is still today's, not this morning's.
    const afternoon = briefing([picked.id], { createdAt: "2026-11-18T13:30:00Z" });
    expect(decide([picked], { briefing: afternoon, now: Date.parse("2026-11-18T14:00:00Z") }).entries[0]?.reasonText).toBe("Picked in today’s Daily Briefing");
    expect(decide([picked], { briefing: briefing([]) }).entries).toEqual([]);
    expect(decide([{ ...picked, state: "snoozed" }], { briefing: briefing([picked.id]) }).entries).toEqual([]);
  });

  it("reads the picks a briefing made by the service's priority alone, never the ones Signal rules moved up", () => {
    const followed = item("followed", { signalRule: "rule-1" });
    const plain = item("plain");
    // The briefing leaned to the Followed item; without Signal rules it would have picked the plain one.
    const leaning = briefing([followed.id], { priorityPicks: [plain.id] });
    expect(decide([followed, plain], { briefing: leaning }).entries.map((e) => e.item.id)).toEqual([plain.id]);
    // A briefing from before Signal rules has only its picks, which are the service's priority alone.
    expect(decide([plain], { briefing: briefing([plain.id]) }).entries[0]?.reason).toBe("picked-this-morning");
  });

  it.each<[string, Partial<BriefingView>]>([
    ["an away summary", { kind: "away" }],
    ["a briefing the owner asked for", { kind: "manual" }],
    ["yesterday's Daily Briefing", { createdAt: "2026-11-17T07:00:00Z" }],
  ])("never picks from %s", (_, over) => {
    const picked = item("picked");
    expect(decide([picked], { briefing: briefing([picked.id], over) }).entries).toEqual([]);
  });

  it.each<[string, Partial<AttentionItemView>, string]>([
    ["a review request", { kind: "review_request", title: "Review checkout retry" }, "Due in 45 min"],
    ["a deadline", { kind: "deadline", title: "Send the invoice" }, "Due in 45 min"],
    ["a reply", {}, "Due in 45 min"],
  ])("lists %s within 2 hours of its due time as nearly late", (_, over, text) => {
    const entry = decide([item("soon", { ...over, dueAt: "2026-11-18T09:45:00Z" })]).entries[0];
    expect([entry?.reason, entry?.reasonText]).toEqual(["reply-nearly-late", text]);
  });

  it.each<[string, string, string, string | null]>([
    ["the evening before, in Copenhagen", "2026-11-17T22:30:00Z", CPH, null],
    ["the afternoon before, in New York", "2026-11-17T22:30:00Z", "America/New_York", null],
    ["on the day, in Copenhagen", "2026-11-18T09:00:00Z", CPH, "due-today"],
    ["late on the day, in New York", "2026-11-19T03:30:00Z", "America/New_York", "due-today"],
    ["the morning after, in Copenhagen", "2026-11-18T23:30:00Z", CPH, null],
  ])("treats a date-only due value as a local date, never due soon: %s", (_, now, timeZone, reason) => {
    const entries = decide([item("dated", { kind: "deadline", dueAt: "2026-11-18" })], { now: Date.parse(now), timeZone }).entries;
    expect(entries.map((e) => e.reason)).toEqual(reason ? [reason] : []);
  });

  it("says how many hours are left when more than one", () => {
    expect(decide([item("soon", { dueAt: "2026-11-18T10:30:00Z" })]).entries[0]?.reasonText).toBe("Due in 2 hours");
  });

  it.each<[string, Partial<AttentionItemView>, string]>([
    ["names who has waited", { title: "Reply to Nora Lind: Pilot scope" }, "Nora Lind has waited since Tuesday"],
    ["says it has waited when no one is named", { title: "Reply to the pilot thread" }, "Waiting since Tuesday"],
  ])("%s since the day the reply came", (_, over, text) => {
    expect(decide([item("waited", { ...over, firstSeenAt: "2026-11-17T08:00:00Z" })]).entries[0]?.reasonText).toBe(text);
  });

  it.each<[string, string, string]>([
    ["2026-11-18T09:12:00Z", "Starts in 12 min, prep not read", "before"],
    ["2026-11-18T08:50:00Z", "Meeting started, prep not read", "during"],
  ])("says when a meeting at %s starts: %s (%s)", (start, text) => {
    expect(decide([prep("handover", start)]).entries[0]?.reasonText).toBe(text);
  });
});

describe("For you now curation", () => {
  it("keeps one entry under the most urgent reason in Inbox order within each reason", () => {
    const pickedMeeting = prep("m");
    const near = item("reply", { dueAt: "2026-11-18T10:00:00Z" });
    const today = item("today", { kind: "deadline", dueAt: "2026-11-18T16:00:00Z" });
    const picked = item("picked");
    const entries = decide([today, picked, near, pickedMeeting], { briefing: briefing([picked.id, pickedMeeting.id]) }).entries;
    expect(entries.map((e) => [e.item.id, e.reason])).toEqual([
      ["m", "meeting-prep"],
      ["reply", "reply-nearly-late"],
      ["today", "due-today"],
      ["picked", "picked-this-morning"],
    ]);
  });

  it("shows at most the named limit, with no count of the rest", () => {
    expect(FOR_YOU_NOW_LIMIT).toBe(5);
    const items = Array.from({ length: 8 }, (_, n) => item(String(n)));
    const result = decide(items, { briefing: briefing(items.map((i) => i.id)) });
    expect(result.entries.map((e) => e.item.id)).toEqual(["0", "1", "2", "3", "4"]);
    expect(result).not.toHaveProperty("moreInInbox");
    expect(forYouNowAnswer(result)).not.toHaveProperty("moreInInbox");
  });

  it("says what comes next when no reason applies", () => {
    expect(decide([], { now: Date.parse("2026-11-18T08:00:00Z") }).quiet).toBe("Nothing right now.");
    expect(decide([prep("next", "2026-11-18T09:20:00Z")], { now: Date.parse("2026-11-18T09:00:00Z") }).quiet).toBe("Nothing right now. Next: prep for next at 10:20");
  });

  it("says tomorrow when the next prep is not today", () => {
    const tomorrow = prep("standup", "2026-11-19T08:00:00Z", { meeting: { start: "2026-11-19T08:00:00Z", end: "2026-11-19T08:30:00Z", meetLink: null, attendees: [] } });
    expect(decide([tomorrow]).quiet).toBe("Nothing right now. Next: prep for standup tomorrow at 09:00");
  });
});

describe("the meeting prep lead time", () => {
  // A meeting at 09:40 UTC; the clock moves, the item stays.
  const meeting = prep("handover", "2026-11-18T09:40:00Z");
  const at = (now: string, meetingPrepLeadMs?: number) => decide([meeting], { now: Date.parse(now), meetingPrepLeadMs }).entries.map((e) => e.reason);

  it.each<[string, number | undefined, string, string]>([
    ["the default of 15 minutes", undefined, "2026-11-18T09:25:00Z", "2026-11-18T09:24:59.999Z"],
    ["a shorter 5 minutes", 5 * 60_000, "2026-11-18T09:35:00Z", "2026-11-18T09:34:59.999Z"],
    ["a longer 30 minutes", 30 * 60_000, "2026-11-18T09:10:00Z", "2026-11-18T09:09:59.999Z"],
  ])("lists meeting prep from %s before the start", (_, lead, from, justBefore) => {
    expect(at(justBefore, lead)).toEqual([]);
    expect(at(from, lead)).toEqual(["meeting-prep"]);
    expect(at("2026-11-18T09:59:59.999Z", lead)).toEqual(["meeting-prep"]);
  });

  it("says which lead time it used, so a clock can read meeting prep's boundary at it", () => {
    expect(decide([meeting]).meetingPrepLeadMs).toBe(DEFAULT_MEETING_PREP_LEAD_MS);
    expect(decide([meeting], { meetingPrepLeadMs: 30 * 60_000 }).meetingPrepLeadMs).toBe(30 * 60_000);
    expect(forYouNowAnswer(decide([meeting], { meetingPrepLeadMs: 30 * 60_000 })).meetingPrepLeadMs).toBe(30 * 60_000);
  });

  it("says the next prep comes when its lead time has not begun", () => {
    const quiet = (meetingPrepLeadMs?: number) => decide([meeting], { now: Date.parse("2026-11-18T09:05:00Z"), meetingPrepLeadMs }).quiet;
    expect(quiet()).toBe("Nothing right now. Next: prep for handover at 10:40");
    expect(quiet(30 * 60_000)).toBe("Nothing right now. Next: prep for handover at 10:40");
    expect(quiet(40 * 60_000)).toBeNull();
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("refuses a lead time of %s", (lead) => {
    expect(() => decide([meeting], { meetingPrepLeadMs: lead })).toThrow(RangeError);
  });
});

describe("when a Heads-up ends", () => {
  it.each<[string, AttentionItemView, BriefingView | null, string, string | null]>([
    ["meeting prep, at the meeting's end", prep("handover"), null, "meeting-prep", "2026-11-18T10:00:00.000Z"],
    ["a reply nearly late by its due time, at that time", item("due", { dueAt: "2026-11-18T10:30:00Z" }), null, "reply-nearly-late", "2026-11-18T10:30:00.000Z"],
    ["a reply that has waited a working day, never by itself", item("waited", { firstSeenAt: "2026-11-17T08:00:00Z" }), null, "reply-nearly-late", null],
    ["an item due today, at local midnight", item("today", { kind: "deadline", dueAt: "2026-11-18T16:00:00Z" }), null, "due-today", "2026-11-18T23:00:00.000Z"],
    ["an item due on today's date, at local midnight", item("dated", { kind: "deadline", dueAt: "2026-11-18" }), null, "due-today", "2026-11-18T23:00:00.000Z"],
    ["a pick from today's Daily Briefing, at local midnight", item("picked"), briefing(["picked"]), "picked-this-morning", "2026-11-18T23:00:00.000Z"],
  ])("ends %s", (_, it, daily, reason, endsAt) => {
    const entry = decide([it], { briefing: daily }).entries[0];
    expect([entry?.reason, entry?.endsAt]).toEqual([reason, endsAt]);
  });
});

describe("Heads-up occurrence ids", () => {
  const idOf = (items: AttentionItemView[], over: Parameters<typeof decide>[1] = {}) => decide(items, over).entries.map((e) => e.occurrenceId);

  it("gives the same id for the same inputs", () => {
    expect(idOf([prep("handover")])).toEqual(idOf([prep("handover")]));
    expect(idOf([prep("handover")])[0]).toMatch(/^[0-9a-f]{32}$/);
  });

  it("gives the same id on a reload a minute later, in another zone, and with other item data", () => {
    const first = idOf([prep("handover")]);
    expect(idOf([prep("handover", undefined, { id: "other-machine-id", updatedAt: "2026-11-18T09:01:00Z", title: "Prepare for Handover (moved room)" })], { now: Date.parse("2026-11-18T09:01:00Z"), timeZone: "America/New_York" })).toEqual(first);
  });

  it("gives a new id when the meeting moves", () => {
    expect(idOf([prep("handover", "2026-11-18T09:12:00Z")])).not.toEqual(idOf([prep("handover", "2026-11-18T09:14:00Z")]));
  });

  it("gives different ids for different reasons for one item", () => {
    // Due today in the morning, nearly late within two hours of its due time.
    const deadline = item("deadline", { kind: "deadline", dueAt: "2026-11-18T13:00:00Z" });
    const morning = decide([deadline]).entries[0]!;
    const later = decide([deadline], { now: Date.parse("2026-11-18T11:30:00Z") }).entries[0]!;
    expect([morning.reason, later.reason]).toEqual(["due-today", "reply-nearly-late"]);
    expect(morning.occurrenceId).not.toBe(later.occurrenceId);
  });

  it("names a meeting prep occurrence outside For you now as the entry For you now draws for it", () => {
    // Spelled with an offset, as a calendar may send it: the occurrence still matches the drawn entry.
    const handover = prep("handover", "2026-11-18T09:12:00+00:00", { meeting: { start: "2026-11-18T09:12:00+00:00", end: "2026-11-18T10:00:00+00:00", meetLink: null, attendees: [] } });
    const drawn = decide([handover]).entries[0]!;
    const now = Date.parse(NOW);
    expect(meetingPrepOccurrence(handover, { now, meetingPrepLeadMs: DEFAULT_MEETING_PREP_LEAD_MS })).toEqual({
      occurrenceId: drawn.occurrenceId,
      about: "2026-11-18T09:12:00.000Z",
      endsAt: drawn.endsAt,
      inWindow: true,
    });
    // Before the lead time begins, and once the meeting ended, it is the same occurrence, outside the window.
    expect(meetingPrepOccurrence(handover, { now, meetingPrepLeadMs: 11 * 60_000 })).toMatchObject({ occurrenceId: drawn.occurrenceId, inWindow: false });
    expect(meetingPrepOccurrence(handover, { now: Date.parse("2026-11-18T10:00:00Z"), meetingPrepLeadMs: DEFAULT_MEETING_PREP_LEAD_MS })).toMatchObject({ occurrenceId: drawn.occurrenceId, inWindow: false });
  });

  it("says a meeting prep occurrence was outside For you now's window when its prep was already read", () => {
    const handover = prep("handover", "2026-11-18T09:12:00Z", { startedAt: "2026-11-18T08:30:00Z" });
    expect(decide([handover]).entries).toEqual([]);
    expect(meetingPrepOccurrence(handover, { now: Date.parse(NOW), meetingPrepLeadMs: DEFAULT_MEETING_PREP_LEAD_MS }).inWindow).toBe(false);
  });

  it("gives different ids for different items with the same reason", () => {
    const [a, b] = idOf([prep("a"), prep("b")]);
    expect(a).not.toBe(b);
  });

  it("gives a new id for the next day's Daily Briefing pick", () => {
    const picked = item("picked");
    const today = idOf([picked], { briefing: briefing(["picked"]) });
    const tomorrow = idOf([picked], { briefing: briefing(["picked"], { id: "b2", createdAt: "2026-11-19T07:00:00Z" }), now: Date.parse("2026-11-19T09:00:00Z") });
    expect(today).toHaveLength(1);
    expect(tomorrow).toHaveLength(1);
    expect(tomorrow).not.toEqual(today);
  });

  it("is what headsUpOccurrenceId gives for the item's key, the reason and the instant it is about", () => {
    expect(idOf([prep("handover")])).toEqual([headsUpOccurrenceId({ itemKey: "key:handover", reason: "meeting-prep", about: "2026-11-18T09:12:00.000Z" })]);
  });

  // The expected ids are FNV-1a 128 over the UTF-8 JSON of the parts, worked out by a separate implementation, so a
  // change to the hash or its input (which would orphan stored interaction history) fails here.
  it.each<[string, string, string, string]>([
    ["gcal:event:abc", "meeting-prep", "2026-11-18T09:12:00.000Z", "2649098dd09fc1fe9ec7611910eb49c2"],
    ["k:ø✓😀", "r", "2026-11-18", "4a3c2bbd4e51d8127ff7977c86d0c688"],
  ])("keeps the id of a known occurrence (%s, %s, %s) across versions", (itemKey, reason, about, id) => {
    expect(headsUpOccurrenceId({ itemKey, reason, about })).toBe(id);
  });
});

describe("The Priority view split", () => {
  const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
  const open = ["a", "b", "c", "d"].map((id) => item(id));

  it("lists every open item once: For you now's entries, then Everything else in the items' order", () => {
    const result = decide(open, { briefing: briefing(["c", "a"]) });
    const { forYouNow, everythingElse } = splitPriority(result.entries, open);
    expect(forYouNow.map((e) => e.item.id)).toEqual(["a", "c"]);
    expect(ids(everythingElse)).toEqual(["b", "d"]);
  });

  it("gives every open item to Everything else when For you now is quiet", () => {
    const { forYouNow, everythingElse } = splitPriority([], open);
    expect(forYouNow).toEqual([]);
    expect(ids(everythingElse)).toEqual(["a", "b", "c", "d"]);
  });

  it("moves an item between the sections as its reason starts and ends", () => {
    const morning = decide(open, { briefing: briefing(["b"]) });
    expect(ids(splitPriority(morning.entries, open).everythingElse)).toEqual(["a", "c", "d"]);
    const later = decide(open, { briefing: null });
    expect(ids(splitPriority(later.entries, open).everythingElse)).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps an entry whose item has left the open list out of Everything else, and Everything else keeps any order", () => {
    const held = decide([item("gone"), ...open], { briefing: briefing(["gone", "d"]) }).entries;
    const { forYouNow, everythingElse } = splitPriority(held, open.toReversed());
    expect(forYouNow.map((e) => e.item.id)).toEqual(["gone", "d"]);
    expect(ids(everythingElse)).toEqual(["c", "b", "a"]);
  });
});
