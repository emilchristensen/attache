import { describe, expect, it } from "vitest";
import { holdEntries } from "../src/for-you-now-hold.ts";
import { decide, item, prep } from "../../../packages/contracts/test/fixtures/for-you-now.ts";

describe("For you now while held", () => {
  it("holds membership and order while held, with each entry's current item and reason, and no words for a reason that ended", () => {
    const reply = item("reply", { dueAt: "2026-11-18T10:30:00Z" });
    const meeting = prep("meeting");
    const held = decide([reply, meeting]);
    expect(held.entries.map((e) => e.item.id)).toEqual(["meeting", "reply"]);
    // Prep started (its reason has ended), the reply's due time moved closer, and a new item became timely.
    const started = { ...meeting, startedAt: "2026-11-18T09:00:00Z" };
    const sooner = { ...reply, dueAt: "2026-11-18T09:45:00Z" };
    const arrived = item("arrived", { dueAt: "2026-11-18T09:30:00Z" });
    const items = [arrived, sooner, started];
    const shown = holdEntries(held, decide(items), items);
    // The started prep keeps its place, but not "prep not read" beside its In progress: its row's own source line shows.
    expect(shown.entries.map((e) => [e.item.id, e.reasonText])).toEqual([
      ["meeting", null],
      ["reply", "Due in 45 min"],
    ]);
    expect(shown.entries[0]!.item.startedAt).toBe("2026-11-18T09:00:00Z");
    expect(shown.moreInInbox).toBe(held.moreInInbox);
  });

  it("keeps an item's last data while held once it has left the Inbox", () => {
    const reply = item("reply", { dueAt: "2026-11-18T10:30:00Z" });
    const held = decide([reply]);
    expect(holdEntries(held, decide([]), []).entries).toEqual(held.entries);
  });
});
