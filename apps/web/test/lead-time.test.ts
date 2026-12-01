import { describe, expect, it } from "vitest";
import { leadTimeProblem, leadTimeSourceText } from "../src/views/lead-time.ts";

describe("leadTimeProblem", () => {
  it.each(["5", "15", "120", " 30 "])("accepts %j, whole minutes from 5 to 120", (text) => {
    expect(leadTimeProblem(text)).toBeNull();
  });

  it.each([
    ["", "Enter the minutes before a meeting."],
    ["  ", "Enter the minutes before a meeting."],
    ["4", "Enter whole minutes from 5 to 120."],
    ["121", "Enter whole minutes from 5 to 120."],
    ["12.5", "Enter whole minutes from 5 to 120."],
    ["-15", "Enter whole minutes from 5 to 120."],
    ["1e2", "Enter whole minutes from 5 to 120."],
    ["thirty", "Enter whole minutes from 5 to 120."],
  ])("refuses %j before asking the service", (text, message) => {
    expect(leadTimeProblem(text)).toBe(message);
  });
});

describe("leadTimeSourceText", () => {
  it("names where the lead time comes from", () => {
    expect(leadTimeSourceText({ minutes: 15, source: "default", updatedAt: null }, "Europe/Copenhagen")).toBe("Default");
    expect(leadTimeSourceText({ minutes: 30, source: "set", updatedAt: "2026-11-18T10:00:00.000Z" }, "Europe/Copenhagen")).toBe("Set by you");
  });

  it("dates a learned lead time by the day it was approved, in the owner's zone", () => {
    expect(leadTimeSourceText({ minutes: 30, source: "learned", updatedAt: "2026-11-18T23:30:00.000Z" }, "Europe/Copenhagen")).toBe("Learned on 19 Nov");
    expect(leadTimeSourceText({ minutes: 30, source: "learned", updatedAt: "2026-11-18T23:30:00.000Z" }, "America/Los_Angeles")).toBe("Learned on 18 Nov");
  });
});
