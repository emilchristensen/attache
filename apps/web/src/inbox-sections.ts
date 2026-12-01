import { splitPriority, type AttentionItemView } from "@attache/contracts";
import type { InboxViewId } from "./inbox-place.ts";
import { ALL_TYPES, withType, type ViewItem } from "./inbox-view.ts";

/**
 * The Inbox's sections, pure. The Priority view with every type draws two: For you now on top, then Everything else,
 * the rows For you now does not hold (`splitPriority`), so no open item is listed twice, with the rows a Signal rule
 * matched first. Every other view, and any type filter, draws one plain list of every row that matches, in the list's
 * order, without For you now and without ranking Signal matches.
 */

/** A row's item, and the Signal rule that matched it, if any. */
type SectionItem = ViewItem & Partial<Pick<AttentionItemView, "signalRule">>;

export interface InboxSections<E, R> {
  /** For you now's entries, or null when the view draws no For you now. */
  forYouNow: E[] | null;
  /** The rows of the one list: Everything else in the Priority view, Signal-matched rows first; every matching row otherwise, in the list's order. */
  rows: R[];
}

export interface SectionsInput<E, R> {
  view: InboxViewId;
  type: string;
  /** For you now as drawn: the route's answer or the Dashboard's own, possibly held still. */
  forYouNow: readonly E[];
  /** The list's rows, in its order. */
  rows: readonly R[];
}

export function inboxSections<E extends { item: { id: string } }, R extends { item: SectionItem }>({ view, type, forYouNow, rows }: SectionsInput<E, R>): InboxSections<E, R> {
  if (view !== "priority" || type !== ALL_TYPES) {
    const matching = new Set(withType(rows.map((r) => r.item), type));
    return { forYouNow: null, rows: rows.filter((r) => matching.has(r.item)) };
  }
  const { forYouNow: entries, everythingElse } = splitPriority(forYouNow, rows.map((r) => r.item));
  const kept = new Set(everythingElse);
  const rest = rows.filter((r) => kept.has(r.item));
  return { forYouNow: entries, rows: [...rest.filter((r) => r.item.signalRule), ...rest.filter((r) => !r.item.signalRule)] };
}

/**
 * What a list shows while the pointer or focus holds it: every live row, and each row it showed when the hold began
 * that has since left (decided on another Machine, resolved by the service) kept in its place with its last data, so
 * no row moves under the owner. Rows the owner added (Show new items, Load more) come in as the live list has them.
 */
export function keepRemoved<R extends { item: { id: string } }>(held: readonly R[], live: readonly R[]): R[] {
  const present = new Set(live.map((r) => r.item.id));
  return held.reduce<R[]>((shown, row, at) => (present.has(row.item.id) ? shown : [...shown.slice(0, at), row, ...shown.slice(at)]), [...live]);
}
