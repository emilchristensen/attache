import { rowText, WAITING_ACTION_STATUSES, type ActionStatus, type AttentionItemView } from "@attache/contracts";
import { type Db, json, placeholders } from "../core/db.ts";
import { notForMeScopes } from "../rules/not-for-me-scopes.ts";
import { deriveState } from "./inbox-record.ts";
import { recordOfRow, type ItemRow } from "./item-rows.ts";

// How Inbox items are served: one item, a list by state, the Decision count's Inbox part, and each item's view.

/**
 * An item row with the status of the draft it links to. The link is never cleared: a finished draft keeps it,
 * and the next draft prepared for the item replaces it, so the status is read here instead of being copied onto the row.
 */
const SELECT_VIEW = "select i.*, a.status as action_status from attention_items i left join actions a on a.id = i.action_id";

/** A source's items it has not resolved yet, whatever the owner decided about them. */
export function unresolvedItems(db: Db, sourceKind: string): AttentionItemView[] {
  return (db.prepare(`${SELECT_VIEW} where i.source_kind = ? and i.resolved_at is null order by i.first_seen_at`).all(sourceKind) as Array<Record<string, unknown>>).map((r) => toView(r));
}

/**
 * How an item is served. `notForMe`: whether its Not for me scopes are offered, which only the Dashboard's routes ask
 * for, and only while this Machine may write rules (ADR 0008); otherwise an item offers none.
 */
export interface ViewOptions {
  notForMe?: boolean;
}

export function getItem(db: Db, id: string, view: ViewOptions = {}): AttentionItemView | null {
  const r = db.prepare(`${SELECT_VIEW} where i.id = ?`).get(id) as Record<string, unknown> | undefined;
  return r ? toView(r, view) : null;
}

export function listItems(db: Db, opts: { states?: string[]; limit?: number } & ViewOptions = {}): AttentionItemView[] {
  const states = opts.states ?? ["open"];
  const rows = db
    .prepare(`${SELECT_VIEW} where i.state in (${placeholders(states)}) order by i.priority desc, coalesce(i.due_at, '9999') asc, i.updated_at desc limit ?`)
    .all(...states, opts.limit ?? 200) as Array<Record<string, unknown>>;
  return rows.map((r) => toView(r, opts));
}

/**
 * How many open items are decisions in the Inbox: every open item except those whose Draft waits, since that
 * decision is the Draft's. The Decision count's Inbox part, exact however many items there are.
 */
export function countOpenDecisions(db: Db): number {
  const waiting = placeholders(WAITING_ACTION_STATUSES);
  const row = db
    .prepare(`select count(*) n from attention_items i left join actions a on a.id = i.action_id where i.state = 'open' and (a.status is null or a.status not in (${waiting}))`)
    .get(...WAITING_ACTION_STATUSES) as { n: number };
  return Number(row.n);
}

function toView(r: Record<string, unknown>, opts: ViewOptions = {}): AttentionItemView {
  const rec = recordOfRow(r as unknown as ItemRow);
  const derived = deriveState(rec.item, rec.decision, String(r.updated_at));
  const view: Omit<AttentionItemView, "notForMe" | "notForMeRule" | "signalRule"> = {
    id: String(r.id),
    key: String(r.item_key),
    kind: String(r.kind),
    title: String(r.title),
    summary: String(r.summary),
    why: (r.why as string) ?? null,
    sourceKind: String(r.source_kind),
    connectionId: (r.connection_id as string) ?? null,
    url: (r.url as string) ?? null,
    dueAt: (r.due_at as string) ?? null,
    priority: Number(r.priority),
    state: r.state as AttentionItemView["state"],
    snoozeUntil: (r.snooze_until as string) ?? null,
    startedAt: derived.startedAt,
    evidence: json(r.evidence, []),
    firstSeenAt: String(r.first_seen_at),
    updatedAt: String(r.updated_at),
    actionId: (r.action_id as string) ?? null,
    actionStatus: (r.action_status as ActionStatus) ?? null,
    changedSinceDecision: !!r.decided_fingerprint && r.decided_fingerprint !== r.fingerprint,
    draftable: json(r.draftable, null),
    meeting: json(r.meeting, null),
  };
  const closedBy = r.state === "dismissed" && rec.decision?.decision === "not_for_me" ? rec.decision.rule : undefined;
  return {
    ...view,
    notForMe: opts.notForMe ? notForMeScopes(view.sourceKind, rec.item.facts, rowText(view).subject).map(({ id, words, rule }) => ({ id, words, rule })) : [],
    notForMeRule: closedBy ? { id: closedBy.id, rule: closedBy.rule } : null,
    signalRule: rec.item.signalRule,
  };
}
