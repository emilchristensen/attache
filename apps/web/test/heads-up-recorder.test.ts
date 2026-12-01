import { describe, expect, it } from "vitest";
import { HeadsUpRecorder, type RecordedEntry } from "../src/heads-up-recorder.ts";

const T0 = Date.parse("2026-11-18T09:50:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const prep: RecordedEntry = { occurrenceId: "a".repeat(32), itemKey: "gcal:handover", reason: "meeting-prep", endsAt: "2026-11-18T10:30:00.000Z" };
const task: RecordedEntry = { occurrenceId: "b".repeat(32), itemKey: "data:launch#agenda", reason: "due-today", endsAt: null };

/** A recorder on a hand-moved clock, on a visible page. */
function recorder() {
  let now = T0;
  const r = new HeadsUpRecorder(() => now, true);
  return { r, move: (ms: number) => (now += ms), at: () => iso(now) };
}

describe("HeadsUpRecorder", () => {
  it("says each occurrence was shown once per page view, however often the list is drawn", () => {
    const { r, move } = recorder();
    r.draw([prep, task]);
    expect(r.take()).toEqual([
      { occurrenceId: prep.occurrenceId, itemKey: prep.itemKey, reason: "meeting-prep", event: "shown", at: iso(T0), endsAt: prep.endsAt },
      { occurrenceId: task.occurrenceId, itemKey: task.itemKey, reason: "due-today", event: "shown", at: iso(T0), endsAt: null },
    ]);
    move(1000);
    r.draw([prep, task]);
    r.draw([task]);
    r.draw([prep, task]);
    expect(r.take().filter((e) => e.event === "shown")).toEqual([]);
    expect(r.take()).toEqual([]);
  });

  it("counts the time an entry was on screen while the page was visible, and sends it when the entry leaves", () => {
    const { r, move, at } = recorder();
    r.draw([prep, task]);
    r.take();
    r.screen(prep.occurrenceId, true);
    move(5000);
    // Scrolled off: the time stops.
    r.screen(prep.occurrenceId, false);
    move(10_000);
    r.screen(prep.occurrenceId, true);
    move(500);
    r.draw([task]);
    expect(r.take()).toEqual([{ occurrenceId: prep.occurrenceId, itemKey: prep.itemKey, reason: "meeting-prep", event: "visible", at: at(), visibleMs: 5500 }]);
  });

  it("sends every entry's time so far when the page hides, then counts afresh", () => {
    const { r, move } = recorder();
    r.draw([prep, task]);
    r.take();
    r.screen(prep.occurrenceId, true);
    r.screen(task.occurrenceId, true);
    move(4000);
    r.page(false);
    expect(r.take().map((e) => [e.occurrenceId, e.event, e.visibleMs])).toEqual([
      [prep.occurrenceId, "visible", 4000],
      [task.occurrenceId, "visible", 4000],
    ]);
    move(30_000);
    r.page(true);
    move(1000);
    r.page(false);
    expect(r.take().map((e) => e.visibleMs)).toEqual([1000, 1000]);
  });

  it("sends nothing for an entry never on screen", () => {
    const { r, move } = recorder();
    r.draw([prep]);
    r.take();
    move(5000);
    r.page(false);
    r.draw([]);
    expect(r.take()).toEqual([]);
  });

  it("says when an entry opens in place", () => {
    const { r, at } = recorder();
    r.draw([prep]);
    r.take();
    r.opened(prep);
    expect(r.take()).toEqual([{ occurrenceId: prep.occurrenceId, itemKey: prep.itemKey, reason: "meeting-prep", event: "opened", at: at() }]);
  });

  it("starts on a hidden page without counting until it shows", () => {
    let now = T0;
    const r = new HeadsUpRecorder(() => now, false);
    r.draw([prep]);
    r.take();
    r.screen(prep.occurrenceId, true);
    now += 10_000;
    r.page(true);
    now += 700;
    r.draw([]);
    expect(r.take().map((e) => e.visibleMs)).toEqual([700]);
  });
});
