import { describe, expect, it } from "vitest";
import { draftTag, rowTime, rowWhy, snoozeChoices, untilText } from "../src/inbox-rows.ts";

describe("a row's time", () => {
  const zone = "Europe/Copenhagen";
  // Wednesday 18 November 2026, 09:30 in Copenhagen.
  const now = Date.parse("2026-11-18T08:30:00Z");
  const cases: Array<[name: string, dueAt: string | null, firstSeenAt: string, text: string]> = [
    ["first seen today shows the clock time", null, "2026-11-18T07:12:00Z", "08:12"],
    ["first seen yesterday", null, "2026-11-17T20:00:00Z", "Yesterday"],
    ["first seen earlier", null, "2026-11-10T09:00:00Z", "10 Nov"],
    ["due today", "2026-11-18", "2026-11-10T09:00:00Z", "Due today"],
    ["due tomorrow", "2026-11-19", "2026-11-10T09:00:00Z", "Due tomorrow"],
    ["due later", "2026-11-21", "2026-11-10T09:00:00Z", "Due 21 Nov"],
    ["past due", "2026-11-10", "2026-11-01T09:00:00Z", "Overdue"],
    ["due at an instant later today", "2026-11-18T15:00:00Z", "2026-11-10T09:00:00Z", "Due today"],
  ];
  it.each(cases)("%s", (_name, dueAt, firstSeenAt, text) => {
    expect(rowTime({ dueAt, firstSeenAt }, now, zone).text).toBe(text);
  });

  it("says the full time for a screen reader and a tooltip", () => {
    expect(rowTime({ dueAt: "2026-11-21", firstSeenAt: "2026-11-10T09:00:00Z" }, now, zone).label).toBe("Due on 21 November");
    expect(rowTime({ dueAt: null, firstSeenAt: "2026-11-18T07:12:00Z" }, now, zone).label).toBe("First seen at 08:12");
  });
});

describe("a row's Draft tag", () => {
  it("names the state of a Draft that still stands for the item", () => {
    expect(draftTag("draft")).toBe("Draft waiting");
    expect(draftTag("approved")).toBe("Draft approved");
    expect(draftTag("revoked")).toBe("Approval ended");
    expect(draftTag("executing")).toBe("Sending");
  });

  it("says nothing for a finished Draft or none", () => {
    for (const s of ["succeeded", "failed", "rejected", "expired", null] as const) expect(draftTag(s)).toBeNull();
  });
});

describe("snooze choices", () => {
  it("offers an hour, tomorrow at 09:00 and next Monday at 09:00, in local time", () => {
    // Wednesday 18 November 2026, 09:30 local.
    const now = new Date(2026, 10, 18, 9, 30);
    expect(snoozeChoices(now)).toEqual([
      { label: "1 hour", iso: new Date(2026, 10, 18, 10, 30).toISOString() },
      { label: "Tomorrow 09:00", iso: new Date(2026, 10, 19, 9, 0).toISOString() },
      { label: "Next Monday", iso: new Date(2026, 10, 23, 9, 0).toISOString() },
    ]);
  });

  it("goes to the Monday after next when today is Monday", () => {
    expect(snoozeChoices(new Date(2026, 10, 23, 8, 0))[2]!.iso).toBe(new Date(2026, 10, 30, 9, 0).toISOString());
  });
});

describe("when a snooze ends", () => {
  const zone = "Europe/Copenhagen";
  const now = Date.parse("2026-11-18T08:30:00Z");
  it.each([
    ["later today", "2026-11-18T10:30:00Z", "11:30"],
    ["tomorrow", "2026-11-19T08:00:00Z", "tomorrow 09:00"],
    ["later", "2026-11-23T08:00:00Z", "23 Nov 09:00"],
  ])("%s", (_name, iso, text) => {
    expect(untilText(iso, now, zone)).toBe(text);
  });
});

describe("why a row is here", () => {
  const zone = "Europe/Copenhagen";
  const meeting = { start: "2026-11-18T13:00:00Z", end: "2026-11-18T14:00:00Z", meetLink: null, attendees: ["Nora"] };
  const prep = { kind: "meeting_prep", why: "A meeting with other people starts within 24 hours.", meeting };
  const at = (iso: string) => Date.parse(iso);

  it.each([
    ["before the start, the same day", "2026-11-18T09:00:00Z", "A meeting with other people starts at 14:00. It leaves the Inbox when it ends at 15:00."],
    ["before the start, the day before", "2026-11-17T22:30:00Z", "A meeting with other people starts tomorrow at 14:00. It leaves the Inbox when it ends tomorrow at 15:00."],
    ["while it runs", "2026-11-18T13:20:00Z", "A meeting with other people, in progress. It leaves the Inbox when it ends at 15:00."],
  ])("meeting prep says why and when it leaves for its phase: %s", (_, now, why) => {
    expect(rowWhy(prep, at(now), zone)).toBe(why);
  });

  it("an end on the next day says so", () => {
    expect(rowWhy({ ...prep, meeting: { ...meeting, end: "2026-11-18T23:30:00Z" } }, at("2026-11-18T13:20:00Z"), zone)).toBe("A meeting with other people, in progress. It leaves the Inbox when it ends tomorrow at 00:30.");
  });

  it("every other row, and meeting prep without its meeting, says the service's words", () => {
    expect(rowWhy({ kind: "deadline", why: "Due today.", meeting: null }, at("2026-11-18T09:00:00Z"), zone)).toBe("Due today.");
    expect(rowWhy({ ...prep, meeting: null }, at("2026-11-18T09:00:00Z"), zone)).toBe(prep.why);
    expect(rowWhy({ kind: "deadline", why: null, meeting: null }, at("2026-11-18T09:00:00Z"), zone)).toBeNull();
  });
});
