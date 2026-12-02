import { describe, expect, it } from "vitest";
import { viewMenuWords, type InboxViewId } from "../src/inbox-place.ts";

describe("the Inbox's View menu button", () => {
  it.each<[string, InboxViewId, string | null, string]>([
    ["says only View in the default view with every type", "priority", null, "View"],
    ["names a view other than the default", "newest", null, "Newest first"],
    ["names the type chosen in the default view", "priority", "Pending reply", "Pending reply"],
    ["names both when both are chosen", "grouped", "Deadline", "Group by type · Deadline"],
    ["names Hidden", "hidden", null, "Hidden"],
  ])("%s", (_, view, type, words) => {
    expect(viewMenuWords(view, type)).toBe(words);
  });
});
