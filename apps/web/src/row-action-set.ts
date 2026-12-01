import type { AttentionItemView } from "@attache/contracts";
import type { IconName } from "./components/icons.tsx";
import { openDraftId } from "./linked-draft.ts";

/**
 * Which actions an Inbox row offers, collapsed and opened, and each one's word and icon. On a fine pointer every
 * action is its icon, with its word as its Tooltip and accessible name, except the opened row's main action, which
 * keeps icon and word; on a coarse pointer every action shows both (`components/IconAction.tsx`, `styles/inbox.css`).
 */
export type RowActionId = "start" | "continue" | "snooze" | "done" | "dismiss" | "open-source" | "reopen" | "not-started" | "view-draft" | "prepare-draft" | "not-for-me";

export const ROW_ACTIONS: Readonly<Record<RowActionId, { word: string; icon: IconName }>> = {
  start: { word: "Start working", icon: "play" },
  continue: { word: "Continue", icon: "forward" },
  snooze: { word: "Snooze", icon: "snooze" },
  done: { word: "Done", icon: "check" },
  dismiss: { word: "Dismiss", icon: "dismiss" },
  "open-source": { word: "Open in the source", icon: "external" },
  reopen: { word: "Reopen", icon: "reopen" },
  "not-started": { word: "Not started", icon: "not-started" },
  "view-draft": { word: "View draft", icon: "view-draft" },
  "prepare-draft": { word: "Prepare draft", icon: "prepare-draft" },
  "not-for-me": { word: "Not for me", icon: "not-for-me" },
};

type RowItem = Pick<AttentionItemView, "state" | "startedAt" | "url" | "actionId" | "actionStatus" | "notForMe">;

/** Not for me, where the item offers it: on a Connection's items only, and only with a scope to choose (no key, ever). */
const notForMe = (item: RowItem): RowActionId[] => (item.notForMe.length ? ["not-for-me"] : []);

const startAction = (item: RowItem): RowActionId => (item.startedAt ? "continue" : "start");

/** A collapsed row's own actions: Start working (Continue once in progress), Snooze, Done and Not for me, while the item is open. */
export function lineActions(item: RowItem): RowActionId[] {
  return item.state === "open" ? [startAction(item), "snooze", "done", ...notForMe(item)] : [];
}

/**
 * An opened row's actions: the main one (View draft for a Draft that stands for the item, Prepare draft for a
 * draftable one, otherwise Start working or Continue), then Open in the source and the decisions.
 */
export function openedActions(item: RowItem, canDraft: boolean): { main: RowActionId | null; others: RowActionId[] } {
  const open = item.state === "open";
  const main: RowActionId | null = openDraftId(item) ? "view-draft" : canDraft && open ? "prepare-draft" : open ? startAction(item) : null;
  const decisions: RowActionId[] = !open ? ["reopen"] : [...(item.startedAt ? (["not-started"] as const) : []), "done", "snooze", "dismiss", ...notForMe(item)];
  return { main, others: [...(item.url ? (["open-source"] as const) : []), ...decisions] };
}
