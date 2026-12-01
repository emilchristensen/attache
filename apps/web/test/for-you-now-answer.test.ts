import { describe, expect, it } from "vitest";
import { DEFAULT_MEETING_PREP_LEAD_MS, forYouNowAnswer } from "@attache/contracts";
import { forYouNowToDraw } from "../src/for-you-now-answer.ts";
import { CPH, NOW, decide, item, prep } from "../../../packages/contracts/test/fixtures/for-you-now.ts";

const reply = item("reply", { dueAt: "2026-11-18T10:30:00Z" });
const meeting = prep("meeting");
const items = [reply, meeting];
const at = { items, briefing: null, now: Date.parse(NOW), timeZone: CPH };
/** #88's rules on the Dashboard's own reads, with the default lead time: the fallback. */
const fallback = decide(items);

/** A service answer with a reason no Dashboard knows yet, so drawing it shows the answer was used. */
const fromService = {
  entries: [{ itemId: "reply", reason: "travel-time", reasonText: "Leave in 10 min", occurrenceId: "0123456789abcdef0123456789abcdef", endsAt: "2026-11-18T10:30:00.000Z" }],
  moreInInbox: 3,
  quiet: null,
  meetingPrepLeadMs: 30 * 60_000,
};

describe("For you now as the Dashboard draws it", () => {
  it("draws the service's answer on the items it holds, a reason it does not know included", () => {
    const drawn = forYouNowToDraw({ ...at, answer: fromService });
    expect(drawn.entries.map((e) => [e.item, e.reason, e.reasonText, e.occurrenceId, e.endsAt])).toEqual([[reply, "travel-time", "Leave in 10 min", "0123456789abcdef0123456789abcdef", "2026-11-18T10:30:00.000Z"]]);
    expect(drawn.moreInInbox).toBe(3);
    expect(drawn.quiet).toBeNull();
    // Home's clock reads meeting prep's boundary at the lead time the list was drawn with.
    expect(drawn.meetingPrepLeadMs).toBe(30 * 60_000);
  });

  it("draws an answer of the shared rules exactly as the rules give it", () => {
    expect(forYouNowToDraw({ ...at, answer: forYouNowAnswer(fallback) })).toEqual(fallback);
  });

  it("works it out itself, with the default lead time, when there is no answer", () => {
    expect(forYouNowToDraw({ ...at, answer: null })).toEqual(fallback);
    expect(fallback.meetingPrepLeadMs).toBe(DEFAULT_MEETING_PREP_LEAD_MS);
  });

  it.each([
    ["a page that is not JSON", "<html>Bad gateway</html>"],
    ["an empty body", undefined],
    ["an answer without its count", { entries: fromService.entries, quiet: null }],
    ["a negative count", { ...fromService, moreInInbox: -1 }],
    ["an answer without its lead time", { ...fromService, meetingPrepLeadMs: undefined }],
    ["a negative lead time", { ...fromService, meetingPrepLeadMs: -1 }],
    ["an entry without reason words", { ...fromService, entries: [{ ...fromService.entries[0], reasonText: "" }] }],
    ["an entry with a malformed occurrence id", { ...fromService, entries: [{ ...fromService.entries[0], occurrenceId: "1" }] }],
    ["an entry with an end that is not an instant", { ...fromService, entries: [{ ...fromService.entries[0], endsAt: "soon" }] }],
    ["an entry for an item the Dashboard does not hold", { ...fromService, entries: [{ ...fromService.entries[0], itemId: "elsewhere" }] }],
  ])("falls back to its own answer for %s", (_, answer) => {
    expect(forYouNowToDraw({ ...at, answer })).toEqual(fallback);
  });
});
