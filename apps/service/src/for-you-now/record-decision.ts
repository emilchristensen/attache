import type { AttentionItemView } from "@attache/contracts";
import type { App } from "../app.ts";
import type { InboxDecisionKind } from "../attention/inbox-record.ts";

/**
 * Record an Inbox decision this Machine just made in its interaction history. Never throws: the decision already
 * stands, and a history that cannot be written is logged, not reported to the owner.
 */
export function recordHeadsUpDecision(app: App, item: AttentionItemView, decision: InboxDecisionKind): void {
  try {
    app.interactionHistory.recordDecision(item, decision);
  } catch (e) {
    app.log.warn("Could not record a decision in the interaction history", { itemKey: item.key, decision, error: (e as Error).message });
  }
}
