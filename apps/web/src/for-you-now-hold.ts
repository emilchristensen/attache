import type { AttentionItemView } from "@attache/contracts";
import type { DrawnEntry, DrawnForYouNow } from "./for-you-now-answer.ts";

/**
 * What shows while the pointer or focus is inside the list: the entries and order of `held` (the list when the hold
 * began), each with its item's current data, so a decision or a replicated change shows at once while nothing moves
 * or leaves. An entry still listed takes its current reason too; one whose reason has ended keeps its place without
 * the reason's words, so its row's own source line shows; one whose item left the Inbox keeps its last data until the
 * hold ends.
 */
export function holdEntries(held: DrawnForYouNow, live: DrawnForYouNow, items: readonly AttentionItemView[]): DrawnForYouNow {
  const listed = new Map(live.entries.map((e) => [e.item.id, e]));
  const current = new Map(items.map((i) => [i.id, i]));
  const entries = held.entries.map((e): DrawnEntry => {
    const now = current.get(e.item.id);
    return listed.get(e.item.id) ?? (now ? { ...e, item: now, reasonText: null } : e);
  });
  return { ...held, entries };
}
