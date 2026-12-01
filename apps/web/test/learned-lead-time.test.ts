import { describe, expect, it } from "vitest";
import type { LeadTimeObservation } from "@attache/contracts";
import { evidenceSummary } from "../src/views/learned-lead-time.ts";

const MINUTE = 60_000;
const CPH = "Europe/Copenhagen";
/** Thursday 26 November 2026, 14:00 in Copenhagen. */
const NOW = Date.parse("2026-11-26T13:00:00.000Z");

const seen = (meetingStart: string, leadMinutes: number): LeadTimeObservation => ({ meetingStart, openedAt: new Date(Date.parse(meetingStart) - leadMinutes * MINUTE).toISOString(), leadMinutes });

describe("evidenceSummary", () => {
  it("names each lead in meeting order, how many meetings and since which day", () => {
    const evidence = [seen("2026-11-23T09:00:00.000Z", 28), seen("2026-11-24T09:00:00.000Z", 31), seen("2026-11-25T09:00:00.000Z", 30)];
    expect(evidenceSummary(evidence, NOW, CPH)).toBe("You opened prep 28, 31 and 30 minutes before three meetings since Monday.");
  });

  it.each([
    ["today", "2026-11-26T08:00:00.000Z", "today"],
    ["yesterday", "2026-11-25T08:00:00.000Z", "since yesterday"],
    ["six days ago", "2026-11-20T08:00:00.000Z", "since Friday"],
    ["a week ago", "2026-11-19T08:00:00.000Z", "since 19 Nov"],
  ])("says when the first meeting was: %s", (_, first, words) => {
    const evidence = [seen(first, 30), seen("2026-11-26T09:00:00.000Z", 30), seen("2026-11-26T10:00:00.000Z", 30)];
    expect(evidenceSummary(evidence, NOW, CPH)).toBe(`You opened prep 30, 30 and 30 minutes before three meetings ${words}.`);
  });

  it("reads the day in the viewer's zone", () => {
    // 23:30 on Sunday in UTC is already Monday in Copenhagen.
    const evidence = [seen("2026-11-22T23:30:00.000Z", 10), seen("2026-11-24T09:00:00.000Z", 10), seen("2026-11-25T09:00:00.000Z", 10)];
    expect(evidenceSummary(evidence, NOW, CPH)).toMatch(/since Monday\.$/);
    expect(evidenceSummary(evidence, NOW, "UTC")).toMatch(/since Sunday\.$/);
  });

  it("names larger counts in digits", () => {
    const evidence = Array.from({ length: 11 }, (_, i) => seen(`2026-11-25T${String(8 + i).padStart(2, "0")}:00:00.000Z`, 30));
    expect(evidenceSummary(evidence, NOW, CPH)).toBe(`You opened prep ${Array(10).fill(30).join(", ")} and 30 minutes before 11 meetings since yesterday.`);
  });

  it("says one lead alone", () => {
    expect(evidenceSummary([seen("2026-11-26T09:00:00.000Z", 20)], NOW, CPH)).toBe("You opened prep 20 minutes before one meeting today.");
  });
});
