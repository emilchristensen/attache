import type { AttentionItemView } from "@attache/contracts";
import type { App } from "../app.ts";
import type { InboxDecisionKind } from "../attention/inbox-record.ts";

/**
 * Record an Inbox decision this Machine just made in its interaction history, and after a meeting prep decision run
 * the lead time rule. Never throws: the decision already stands, and a history that cannot be written is logged, not
 * reported to the owner.
 */
export function recordHeadsUpDecision(app: App, item: AttentionItemView, decision: InboxDecisionKind): void {
  let recorded;
  try {
    recorded = app.interactionHistory.recordDecision(item, decision);
  } catch (e) {
    app.log.warn("Could not record a decision in the interaction history", { itemKey: item.key, decision, error: (e as Error).message });
    return;
  }
  if (recorded?.reason === "meeting-prep" && app.refreshLearnedLeadTime()) app.bus.emit("event", { type: "for-you-now.changed" });
}
