import { describe, expect, it } from "vitest";
import { forYouNowAnswer, type AttentionItemView } from "@attache/contracts";
import { inboxSections, keepRemoved } from "../src/inbox-sections.ts";
import { forYouNowToDraw } from "../src/for-you-now-answer.ts";
import { ALL_TYPES } from "../src/inbox-view.ts";
import type { InboxViewId } from "../src/inbox-place.ts";
import { briefing, CPH, decide, item, NOW } from "../../../packages/contracts/test/fixtures/for-you-now.ts";

// The Inbox's sections: the Priority view's two (For you now on top, Everything else below) or one plain list.

const reply = item("reply");
const deadline = item("deadline", { kind: "deadline", sourceKind: "vault" });
const picked = item("picked");
const pickedDeadline = item("picked-deadline", { kind: "deadline", sourceKind: "vault" });
const items = [reply, deadline, picked, pickedDeadline];
const rows = items.map((i) => ({ item: i }));
const entries = decide(items, { briefing: briefing([picked.id, pickedDeadline.id]) }).entries;

const sections = (view: InboxViewId, type: string) => {
  const s = inboxSections({ view, type, forYouNow: entries, rows });
  return { forYouNow: s.forYouNow?.map((e) => e.item.id) ?? null, rows: s.rows.map((r) => r.item.id) };
};

describe("the Inbox's sections", () => {
  it.each<[InboxViewId, string, { forYouNow: string[] | null; rows: string[] }]>([
    ["priority", ALL_TYPES, { forYouNow: ["picked", "picked-deadline"], rows: ["reply", "deadline"] }],
    ["priority", "deadline", { forYouNow: null, rows: ["deadline", "picked-deadline"] }],
    ["priority", "pending_reply", { forYouNow: null, rows: ["reply", "picked"] }],
    ["newest", ALL_TYPES, { forYouNow: null, rows: ["reply", "deadline", "picked", "picked-deadline"] }],
    ["newest", "deadline", { forYouNow: null, rows: ["deadline", "picked-deadline"] }],
    ["grouped", ALL_TYPES, { forYouNow: null, rows: ["reply", "deadline", "picked", "picked-deadline"] }],
    ["grouped", "pending_reply", { forYouNow: null, rows: ["reply", "picked"] }],
    ["hidden", ALL_TYPES, { forYouNow: null, rows: ["reply", "deadline", "picked", "picked-deadline"] }],
    ["hidden", "deadline", { forYouNow: null, rows: ["deadline", "picked-deadline"] }],
  ])("%s with type %s", (view, type, expected) => {
    expect(sections(view, type)).toEqual(expected);
  });

  it("brings For you now back when the type filter is cleared", () => {
    expect(sections("priority", "deadline").forYouNow).toBeNull();
    expect(sections("priority", ALL_TYPES).forYouNow).toEqual(["picked", "picked-deadline"]);
  });

  it("draws only the quiet For you now, and every open item below it, when nothing is urgent", () => {
    const quiet = inboxSections({ view: "priority", type: ALL_TYPES, forYouNow: [], rows });
    expect(quiet.forYouNow).toEqual([]);
    expect(quiet.rows.map((r) => r.item.id)).toEqual(["reply", "deadline", "picked", "picked-deadline"]);
  });

  it("draws the same two sections from the service's answer and from the Dashboard's own fallback", () => {
    const at = { items, briefing: briefing([picked.id, pickedDeadline.id]), now: Date.parse(NOW), timeZone: CPH };
    const fallback = forYouNowToDraw({ ...at, answer: null });
    const route = forYouNowToDraw({ ...at, answer: forYouNowAnswer(decide(items, { briefing: at.briefing })) });
    const drawn = (d: typeof fallback) => {
      const s = inboxSections({ view: "priority", type: ALL_TYPES, forYouNow: d.entries, rows });
      return { forYouNow: s.forYouNow!.map((e) => e.item.id), rows: s.rows.map((r) => r.item.id) };
    };
    expect(drawn(route)).toEqual(drawn(fallback));
    expect(drawn(route)).toEqual({ forYouNow: ["picked", "picked-deadline"], rows: ["reply", "deadline"] });
  });
});

describe("Signal-matched items in Everything else", () => {
  // Rows in the list's order: the service's priority. Two of them a Signal rule matched.
  const plain = item("plain", { priority: 80 });
  const followedReply = item("followed-reply", { priority: 70, signalRule: "rule-releases" });
  const other = item("other", { kind: "deadline", sourceKind: "vault", priority: 60 });
  const followed = item("followed", { kind: "signal_match", sourceKind: "slack", priority: 50, signalRule: "rule-releases" });
  const urgent = item("urgent", { priority: 40 });
  const listed = [plain, followedReply, other, followed, urgent].map((i) => ({ item: i }));
  const forYouNow = decide([urgent], { briefing: briefing([urgent.id]) }).entries;
  const drawn = (view: InboxViewId, type: string) => inboxSections({ view, type, forYouNow, rows: listed }).rows.map((r) => r.item.id);

  it.each<[InboxViewId, string, string[]]>([
    ["priority", ALL_TYPES, ["followed-reply", "followed", "plain", "other"]],
    ["priority", "deadline", ["other"]],
    ["priority", "pending_reply", ["plain", "followed-reply", "urgent"]],
    ["newest", ALL_TYPES, ["plain", "followed-reply", "other", "followed", "urgent"]],
    ["grouped", ALL_TYPES, ["plain", "followed-reply", "other", "followed", "urgent"]],
    ["hidden", ALL_TYPES, ["plain", "followed-reply", "other", "followed", "urgent"]],
  ])("%s with type %s", (view, type, expected) => {
    expect(drawn(view, type)).toEqual(expected);
  });
});

describe("Everything else while the Inbox area is held", () => {
  const row = (id: string, over: Partial<AttentionItemView> = {}) => ({ item: item(id, over) });

  it("keeps a row that left the list in its place, with its last data", () => {
    const held = [row("a"), row("b"), row("c")];
    const live = [row("a", { title: "A, edited" }), row("c")];
    expect(keepRemoved(held, live).map((r) => [r.item.id, r.item.title])).toEqual([
      ["a", "A, edited"],
      ["b", "Reply to b"],
      ["c", "Reply to c"],
    ]);
  });

  it("keeps every live row, one the owner added included, and changes nothing when no row left", () => {
    const held = [row("a"), row("b")];
    expect(keepRemoved(held, [row("new"), row("a"), row("b")]).map((r) => r.item.id)).toEqual(["new", "a", "b"]);
    expect(keepRemoved(held, held)).toEqual(held);
  });

  it("puts a row that left at the end when the list has grown shorter than its place", () => {
    expect(keepRemoved([row("a"), row("b"), row("c")], [row("a")]).map((r) => r.item.id)).toEqual(["a", "b", "c"]);
  });
});
