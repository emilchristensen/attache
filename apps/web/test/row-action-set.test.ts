import { describe, expect, it } from "vitest";
import { ICON_NAMES } from "../src/components/icons.tsx";
import { ROW_ACTIONS, lineActions, openedActions, type RowActionId } from "../src/row-action-set.ts";
import { DECISION_KEYS, MOVE_KEYS } from "../src/row-keys.ts";

type Item = Parameters<typeof openedActions>[0];
/** A review request from GitHub: it offers Not for me. */
const SCOPES: Item["notForMe"] = [{ id: "item", words: "This pull request", rule: "this pull request" }];
const item = (over: Partial<Item> = {}): Item => ({ state: "open", startedAt: null, url: "https://github.com/acme/web/pull/42", actionId: null, actionStatus: null, notForMe: SCOPES, ...over });
/** An item from no Connection rules apply to, such as a Fact to check or a Replication notice: no Not for me. */
const system = (over: Partial<Item> = {}): Item => item({ notForMe: [], ...over });

describe("the actions a collapsed Inbox row shows", () => {
  it.each([
    ["an open item: Start working, Snooze, Done, Not for me", item(), ["start", "snooze", "done", "not-for-me"]],
    ["an item in progress: Continue instead of Start working", item({ startedAt: "2026-11-18T08:00:00Z" }), ["continue", "snooze", "done", "not-for-me"]],
    ["an item that offers no Not for me (a Fact to check, a System item)", system(), ["start", "snooze", "done"]],
    ["a snoozed item: none", item({ state: "snoozed" }), []],
    ["a dismissed item: none", item({ state: "dismissed" }), []],
  ] as const)("%s", (_, it_, ids) => {
    expect(lineActions(it_)).toEqual(ids);
  });
});

describe("the actions an opened Inbox row shows", () => {
  const cases: Array<[name: string, item: Item, canDraft: boolean, main: RowActionId | null, others: RowActionId[]]> = [
    ["a waiting Draft leads with View draft", item({ actionId: "d1", actionStatus: "draft" }), true, "view-draft", ["open-source", "done", "snooze", "dismiss", "not-for-me"]],
    ["a draftable item leads with Prepare draft", item(), true, "prepare-draft", ["open-source", "done", "snooze", "dismiss", "not-for-me"]],
    ["any other open item leads with Start working", item(), false, "start", ["open-source", "done", "snooze", "dismiss", "not-for-me"]],
    ["an item in progress leads with Continue and offers Not started", item({ startedAt: "2026-11-18T08:00:00Z" }), false, "continue", ["open-source", "not-started", "done", "snooze", "dismiss", "not-for-me"]],
    ["a finished Draft no longer stands for the item", item({ actionId: "d1", actionStatus: "rejected" }), true, "prepare-draft", ["open-source", "done", "snooze", "dismiss", "not-for-me"]],
    ["an item with no link has no Open in the source", item({ url: null }), false, "start", ["done", "snooze", "dismiss", "not-for-me"]],
    ["an item that offers no Not for me has the other decisions", system(), false, "start", ["open-source", "done", "snooze", "dismiss"]],
    ["a snoozed item only offers Reopen", item({ state: "snoozed" }), false, null, ["open-source", "reopen"]],
    ["a dismissed item with a waiting Draft still views it", item({ state: "dismissed", actionId: "d1", actionStatus: "approved" }), false, "view-draft", ["open-source", "reopen"]],
  ];
  it.each(cases)("%s", (_, it_, canDraft, main, others) => {
    expect(openedActions(it_, canDraft)).toEqual({ main, others });
  });
});

describe("each row action's word and icon", () => {
  it("names every action by its word, from the Dashboard's own icon set", () => {
    expect(Object.fromEntries(Object.entries(ROW_ACTIONS).map(([id, a]) => [id, a.word]))).toEqual({
      start: "Start working",
      continue: "Continue",
      snooze: "Snooze",
      done: "Done",
      dismiss: "Dismiss",
      "open-source": "Open in the source",
      reopen: "Reopen",
      "not-started": "Not started",
      "view-draft": "View draft",
      "prepare-draft": "Prepare draft",
      "not-for-me": "Not for me",
    });
    for (const a of Object.values(ROW_ACTIONS)) expect(ICON_NAMES).toContain(a.icon);
  });

  it("gives Not for me no key: a slip of the finger never stops Attache taking in a source", () => {
    expect([...Object.values(DECISION_KEYS), ...Object.values(MOVE_KEYS)]).not.toContain("not-for-me");
    expect(Object.values(DECISION_KEYS)).toEqual(["start", "done", "snooze", "dismiss"]);
  });

  it("gives each action its own icon", () => {
    const icons = Object.values(ROW_ACTIONS).map((a) => a.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });
});
