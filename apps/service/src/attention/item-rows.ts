import type { AttentionItemView } from "@attache/contracts";
import { type Db, json } from "../core/db.ts";
import { deriveState, INBOX_RECORD_VERSION, unknownFieldsOf, type InboxDecisionPart, type InboxRecord, type InboxUnknownFields } from "./inbox-record.ts";

/**
 * The Inbox's rows in the service database and the replicated records they hold: reading a row as its record, and
 * storing a record as this Machine's row with its state worked out. What the Inbox does with them is `engine.ts`; how
 * an item is served is `item-view.ts`.
 */

export interface ItemRow {
  id: string;
  item_key: string;
  fingerprint: string;
  kind: string;
  title: string;
  summary: string;
  why: string | null;
  source_kind: string;
  connection_id: string | null;
  evidence: string;
  url: string | null;
  due_at: string | null;
  priority: number;
  state: AttentionItemView["state"];
  snooze_until: string | null;
  decided_fingerprint: string | null;
  first_seen_at: string;
  updated_at: string;
  last_briefing_id: string | null;
  action_id: string | null;
  draftable: string | null;
  resolved_at: string | null;
  decision: string | null;
  machine: string | null;
  meeting: string | null;
  rule_facts: string | null;
  signal_rule: string | null;
  unknown_fields: string | null;
}

export function rowByKey(db: Db, key: string): ItemRow | undefined {
  return db.prepare("select * from attention_items where item_key = ?").get(key) as unknown as ItemRow | undefined;
}

/** The replicated record of a row: everything but this Machine's own links (drafts, briefings). */
export function recordOfRow(r: ItemRow): InboxRecord {
  const unknown = json<InboxUnknownFields | null>(r.unknown_fields, null) ?? { record: {}, item: {} };
  return {
    ...unknown.record,
    version: INBOX_RECORD_VERSION,
    id: r.id,
    key: r.item_key,
    item: {
      ...unknown.item,
      fingerprint: r.fingerprint,
      kind: r.kind,
      title: r.title,
      summary: r.summary,
      why: r.why ?? null,
      sourceKind: r.source_kind,
      connectionId: r.connection_id ?? null,
      url: r.url ?? null,
      dueAt: r.due_at ?? null,
      priority: Number(r.priority),
      evidence: json(r.evidence, []),
      draftable: json(r.draftable, null),
      firstSeenAt: r.first_seen_at,
      updatedAt: r.updated_at,
      resolvedAt: r.resolved_at ?? null,
      machine: json(r.machine, null),
      meeting: json(r.meeting, null),
      facts: json(r.rule_facts, null),
      signalRule: r.signal_rule ?? null,
    },
    decision: json<InboxDecisionPart | null>(r.decision, null),
  };
}

export function recordByKey(db: Db, key: string): InboxRecord | null {
  const r = rowByKey(db, key);
  return r ? recordOfRow(r) : null;
}

export function allRows(db: Db): ItemRow[] {
  return db.prepare("select * from attention_items order by item_key").all() as unknown as ItemRow[];
}

export function allRecords(db: Db): InboxRecord[] {
  return allRows(db).map(recordOfRow);
}

/**
 * Store a record as this Machine's row, with its state worked out at `now`.
 * The row keeps its local links to drafts and briefings; `briefingId` replaces the briefing link when given.
 */
export function storeRecord(db: Db, rec: InboxRecord, now: string, briefingId?: string | null): AttentionItemView["state"] {
  const { item, decision } = rec;
  const derived = deriveState(item, decision, now);
  const values = [
    rec.id, item.fingerprint, item.kind, item.title, item.summary, item.why, item.sourceKind, item.connectionId, JSON.stringify(item.evidence), item.url, item.dueAt, item.priority,
    derived.state, derived.snoozeUntil, derived.decidedFingerprint, item.firstSeenAt, item.updatedAt, item.draftable ? JSON.stringify(item.draftable) : null,
    item.resolvedAt, decision ? JSON.stringify(decision) : null, item.machine ? JSON.stringify(item.machine) : null, item.meeting ? JSON.stringify(item.meeting) : null,
    item.facts ? JSON.stringify(item.facts) : null, item.signalRule, jsonOrNull(unknownFieldsOf(rec)),
  ] as const;
  const prev = rowByKey(db, rec.key);
  if (!prev) {
    db.prepare(
      `insert into attention_items (id, fingerprint, kind, title, summary, why, source_kind, connection_id, evidence, url, due_at, priority, state, snooze_until, decided_fingerprint, first_seen_at, updated_at, draftable, resolved_at, decision, machine, meeting, rule_facts, signal_rule, unknown_fields, item_key, last_briefing_id)
       values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(...values, rec.key, briefingId ?? null);
  } else {
    db.prepare(
      `update attention_items set id = ?, fingerprint = ?, kind = ?, title = ?, summary = ?, why = ?, source_kind = ?, connection_id = ?, evidence = ?, url = ?, due_at = ?, priority = ?,
         state = ?, snooze_until = ?, decided_fingerprint = ?, first_seen_at = ?, updated_at = ?, draftable = ?, resolved_at = ?, decision = ?, machine = ?, meeting = ?, rule_facts = ?, signal_rule = ?, unknown_fields = ?, last_briefing_id = ?
       where item_key = ?`,
    ).run(...values, briefingId === undefined ? prev.last_briefing_id : briefingId, rec.key);
  }
  return derived.state;
}

function jsonOrNull(value: unknown): string | null {
  return value === null ? null : JSON.stringify(value);
}
