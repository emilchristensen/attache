import { describe, expect, it } from "vitest";
import { ICON_NAMES } from "../src/components/icons.tsx";
import { ROW_ACTIONS, lineActions, openedActions, type RowActionId } from "../src/row-action-set.ts";

type Item = Parameters<typeof openedActions>[0];
const item = (over: Partial<Item> = {}): Item => ({ state: "open", startedAt: null, url: "https://github.com/acme/web/pull/42", actionId: null, actionStatus: null, ...over });

describe("the actions a collapsed Inbox row shows", () => {
  it.each([
    ["an open item: Start working, Snooze, Done", item(), ["start", "snooze", "done"]],
    ["an item in progress: Continue instead of Start working", item({ startedAt: "2026-11-18T08:00:00Z" }), ["continue", "snooze", "done"]],
    ["a snoozed item: none", item({ state: "snoozed" }), []],
    ["a dismissed item: none", item({ state: "dismissed" }), []],
  ] as const)("%s", (_, it_, ids) => {
    expect(lineActions(it_)).toEqual(ids);
  });
});

describe("the actions an opened Inbox row shows", () => {
  const cases: Array<[name: string, item: Item, canDraft: boolean, main: RowActionId | null, others: RowActionId[]]> = [
    ["a waiting Draft leads with View draft", item({ actionId: "d1", actionStatus: "draft" }), true, "view-draft", ["open-source", "done", "snooze", "dismiss"]],
    ["a draftable item leads with Prepare draft", item(), true, "prepare-draft", ["open-source", "done", "snooze", "dismiss"]],
    ["any other open item leads with Start working", item(), false, "start", ["open-source", "done", "snooze", "dismiss"]],
    ["an item in progress leads with Continue and offers Not started", item({ startedAt: "2026-11-18T08:00:00Z" }), false, "continue", ["open-source", "not-started", "done", "snooze", "dismiss"]],
    ["a finished Draft no longer stands for the item", item({ actionId: "d1", actionStatus: "rejected" }), true, "prepare-draft", ["open-source", "done", "snooze", "dismiss"]],
    ["an item with no link has no Open in the source", item({ url: null }), false, "start", ["done", "snooze", "dismiss"]],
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
    });
    for (const a of Object.values(ROW_ACTIONS)) expect(ICON_NAMES).toContain(a.icon);
  });

  it("gives each action its own icon", () => {
    const icons = Object.values(ROW_ACTIONS).map((a) => a.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });
});
