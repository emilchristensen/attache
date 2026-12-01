import { describe, expect, it } from "vitest";
import { DEFAULT_MEETING_PREP_LEAD_MS, MINUTE_MS } from "@attache/contracts";
import { meetingBoundaries } from "../src/heads-up-clock.ts";
import { JOIN_WINDOW_MS } from "../src/heads-up-rules.ts";
import { item, prep } from "../../../packages/contracts/test/fixtures/for-you-now.ts";

/** A meeting that starts 20 seconds past the minute, so its boundaries fall between Home's minute ticks. */
const START = "2026-11-18T09:12:20Z";
const END = "2026-11-18T10:00:00Z";
const meeting = prep("meeting", START, { meeting: { start: START, end: END, meetLink: null, attendees: [] } });
const start = Date.parse(START);

describe("meetingBoundaries", () => {
  it.each([
    ["the default lead time", DEFAULT_MEETING_PREP_LEAD_MS],
    ["a lead time of 30 minutes", 30 * MINUTE_MS],
    ["a lead time of 5 minutes", 5 * MINUTE_MS],
  ])("reads the clock when meeting prep comes at %s, when Join shows, and when the meeting starts and ends", (_, lead) => {
    expect(meetingBoundaries([meeting], lead)).toEqual([start - lead, start - JOIN_WINDOW_MS, start, Date.parse(END)]);
  });

  it("has no boundaries for items without a meeting, or before the Inbox is read", () => {
    expect(meetingBoundaries([item("reply")], 30 * MINUTE_MS)).toEqual([]);
    expect(meetingBoundaries(null, 30 * MINUTE_MS)).toEqual([]);
  });
});
