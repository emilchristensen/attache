import { randomUUID } from "node:crypto";
import type { AttentionItemView, Coverage } from "@attache/contracts";
import { type Db, json, nowIso, tx } from "../core/db.ts";
import { fingerprint } from "./fingerprint.ts";
import type { AttentionCandidate } from "../connectors/types.ts";
import { isFullyCovered } from "../connectors/types.ts";
import { deriveState, INBOX_RECORD_VERSION, type InboxDecisionKind, type InboxDecisionPart, type InboxItemPart, type InboxRuleFacts, type InboxMachine, type InboxRecord } from "./inbox-record.ts";
import { allRows, recordOfRow, rowByKey, storeRecord, type ItemRow } from "./item-rows.ts";
import { getItem } from "./item-view.ts";

export interface CandidateWithSource extends AttentionCandidate {
  sourceKind: string;
  connectionId: string | null;
  fingerprint: string;
  evidence: AttentionItemView["evidence"];
  /** What the observation reported, by the rule vocabulary's fields; left out for a source rules do not apply to. */
  facts?: InboxRuleFacts | null;
}

/** One Source refresh, as the Inbox applies it. */
export interface AppliedSource {
  sourceKind: string;
  connectionId: string | null;
  coverage: Coverage;
  previousCoverage: Coverage | null;
  /**
   * Keys of items whose observation a Noise rule kept out of this refresh: the source still reports them. An item
   * closed as Not for me among them stays as it is, so the Hidden view keeps it, with its Undo, while its rule lasts;
   * one the owner reopened stays open until they decide it again.
   */
  keptOut?: readonly string[];
}

export interface ApplyResult {
  created: string[];
  changed: string[];
  unchanged: string[];
  resolved: string[];
  keptDismissed: string[];
  reopened: string[];
  /** Keys whose replicated record changed, so its file in the Brain must be written. */
  touched: string[];
}

/** When "now" is and which Machine is writing; tests and old callers get the system clock and no Machine. */
export interface InboxContext {
  now: () => string;
  machine: () => InboxMachine | null;
}

const SYSTEM: InboxContext = { now: nowIso, machine: () => null };

function itemOf(c: CandidateWithSource, firstSeenAt: string, now: string, machine: InboxMachine | null): InboxItemPart {
  return {
    fingerprint: c.fingerprint,
    kind: c.kind,
    title: c.title,
    summary: c.summary,
    why: c.why ?? null,
    sourceKind: c.sourceKind,
    connectionId: c.connectionId,
    url: c.url ?? null,
    dueAt: c.dueAt ?? null,
    priority: c.priority,
    evidence: c.evidence,
    draftable: c.draftable ?? null,
    firstSeenAt,
    updatedAt: now,
    resolvedAt: null,
    machine,
    meeting: meetingOf(c),
    facts: c.facts ?? null,
    signalRule: c.signalRule ?? null,
  };
}

/** The meeting the source reports, keeping fields a later release added to the one the record holds. */
function meetingOf(c: CandidateWithSource, held: InboxItemPart["meeting"] = null): InboxItemPart["meeting"] {
  return c.meeting ? { ...held, ...c.meeting } : null;
}

/** Whether the source said something new about the item, beyond when it last looked. */
function reworded(prev: InboxItemPart, c: CandidateWithSource): boolean {
  const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  return prev.title !== c.title || prev.summary !== c.summary || differs(prev.draftable, c.draftable ?? null) || differs(prev.meeting, c.meeting ?? null) || differs(prev.facts, c.facts ?? null) || prev.signalRule !== (c.signalRule ?? null);
}

/**
 * Apply one source's candidates to the attention inbox.
 *
 * - New key → open item.
 * - Same key, same fingerprint → no change (dismissed stays dismissed; no repeat alert).
 * - Same key, new fingerprint → updated; a dismissed/done item reopens because its evidence changed.
 * - Key absent → resolved only when this source was fully covered now AND on its previous run, unless a Noise rule
 *   kept its observation out and the owner closed it as Not for me or reopened it.
 */
export function applyCandidates(
  db: Db,
  source: AppliedSource,
  candidates: CandidateWithSource[],
  briefingId: string | null = null,
  ctx: InboxContext = SYSTEM,
): ApplyResult {
  const out: ApplyResult = { created: [], changed: [], unchanged: [], resolved: [], keptDismissed: [], reopened: [], touched: [] };
  const now = ctx.now();
  const machine = ctx.machine();
  tx(db, () => {
    const existing = db
      .prepare("select * from attention_items where source_kind = ? and coalesce(connection_id,'') = coalesce(?, '')")
      .all(source.sourceKind, source.connectionId) as unknown as ItemRow[];
    const seen = new Set<string>();
    for (const c of candidates) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      const prev = rowByKey(db, c.key);
      if (!prev) {
        storeRecord(db, { version: INBOX_RECORD_VERSION, id: randomUUID(), key: c.key, item: itemOf(c, now, now, machine), decision: null }, now, briefingId);
        out.created.push(c.key);
        out.touched.push(c.key);
        continue;
      }
      const rec = recordOfRow(prev);
      if (prev.fingerprint === c.fingerprint && !rec.item.resolvedAt) {
        // Same evidence: refresh what it says without alerting again; it replicates only when its wording changed.
        const again = reworded(rec.item, c);
        storeRecord(db, { ...rec, item: { ...rec.item, title: c.title, summary: c.summary, evidence: c.evidence, draftable: c.draftable ?? null, meeting: meetingOf(c, rec.item.meeting), facts: c.facts ?? null, signalRule: c.signalRule ?? null, ...(again ? { updatedAt: now, machine } : {}) } }, now);
        if (again) out.touched.push(c.key);
        out.unchanged.push(c.key);
        if (prev.state === "dismissed") out.keptDismissed.push(c.key);
        continue;
      }
      // Evidence changed, or an item its source had resolved came back.
      // The source's new report replaces every field this release knows; fields a later release added stay.
      const state = storeRecord(db, { ...rec, item: { ...rec.item, ...itemOf(c, rec.item.firstSeenAt, now, machine) } }, now, briefingId);
      out.touched.push(c.key);
      if (prev.fingerprint === c.fingerprint && state !== "open") {
        out.unchanged.push(c.key);
        continue;
      }
      if ((prev.state === "dismissed" || prev.state === "resolved") && state === "open") out.reopened.push(c.key);
      out.changed.push(c.key);
    }
    const canResolve = isFullyCovered(source.coverage) && isFullyCovered(source.previousCoverage);
    if (canResolve) {
      const keptOut = new Set(source.keptOut ?? []);
      for (const r of existing) {
        if (seen.has(r.item_key) || r.state === "resolved") continue;
        const rec = recordOfRow(r);
        if (keptOut.has(r.item_key) && staysWhileKeptOut(rec.decision)) continue;
        storeRecord(db, { ...rec, item: { ...rec.item, resolvedAt: now, updatedAt: now, machine } }, now);
        out.resolved.push(r.item_key);
        out.touched.push(r.item_key);
      }
    }
  });
  return out;
}

/**
 * Whether an item whose observation a Noise rule keeps out stays as it is rather than resolving: one closed as Not for
 * me keeps its Undo in the Hidden view, and one the owner reopened (Undo of Not for me, or Reopen) waits for the owner
 * to decide it again, though another rule still keeps its observation out.
 */
function staysWhileKeptOut(decision: InboxDecisionPart | null): boolean {
  return decision?.decision === "not_for_me" || decision?.decision === "reopen";
}

/** What a decision may carry beyond its kind: Snooze's time, Not for me's rule. */
export interface DecisionDetail {
  until?: string | undefined;
  rule?: InboxDecisionPart["rule"];
}

export function decide(db: Db, id: string, decision: InboxDecisionKind, actor: string, detail: DecisionDetail = {}, ctx: InboxContext = SYSTEM): AttentionItemView {
  const row = db.prepare("select * from attention_items where id = ?").get(id) as unknown as ItemRow | undefined;
  if (!row) throw new Error("not_found");
  const now = ctx.now();
  const { until, rule } = detail;
  if (decision === "snooze" && (!until || until <= now)) throw new Error("Snooze needs a future time");
  if ((decision === "not_for_me") !== (rule !== undefined)) throw new Error("Not for me, and only Not for me, names the rule it made");
  const part: InboxDecisionPart = { decision, fingerprint: row.fingerprint, until: decision === "snooze" ? until! : null, at: now, actor, machine: ctx.machine(), ...(rule ? { rule } : {}) };
  tx(db, () => {
    storeRecord(db, { ...recordOfRow(row), decision: part }, now);
    logDecision(db, row.item_key, part);
  });
  return getItem(db, id)!;
}

function logDecision(db: Db, key: string, d: InboxDecisionPart): void {
  db.prepare("insert into attention_decisions (item_key, fingerprint, decision, until, at, actor) values (?,?,?,?,?,?)").run(key, d.fingerprint, d.decision, d.until, d.at, d.machine ? `${d.actor} on ${d.machine.name}` : d.actor);
}

/**
 * Take in a record another Machine wrote. A decision this Machine has not seen
 * yet is added to its decision log. Returns whether anything changed here.
 */
export function takeRecord(db: Db, rec: InboxRecord, now: string): boolean {
  const prev = rowByKey(db, rec.key);
  const before = prev ? recordOfRow(prev) : null;
  if (before && JSON.stringify(before) === JSON.stringify(rec)) return false;
  tx(db, () => {
    storeRecord(db, rec, now);
    if (rec.decision && JSON.stringify(rec.decision) !== JSON.stringify(before?.decision ?? null)) logDecision(db, rec.key, rec.decision);
  });
  return true;
}

/**
 * Work every item's state out again from its record at `now`, and store it where the row held another
 * state, snooze time or decided fingerprint. Those columns are only this Machine's copy of what
 * the record gives: a database from an earlier release can hold one the record does not give,
 * which nothing else would correct. Returns the keys of the rows it corrected.
 */
export function rederiveStates(db: Db, now: string): string[] {
  return rederive(db, allRows(db), now);
}

/**
 * Apply what the passing of time changes by `now`: snoozes that ended wake, and meeting prep items whose
 * meeting has ended are resolved. Each row takes the state its record gives; the record, its report time
 * included, stays as it is. Returns the keys of the items whose state changed.
 */
export function passTime(db: Db, now: string): string[] {
  const due = db.prepare("select * from attention_items where (state = 'snoozed' and snooze_until <= ?) or (meeting is not null and state != 'resolved')").all(now) as unknown as ItemRow[];
  return rederive(db, due, now);
}

/**
 * The soonest end of a meeting whose prep item has not been resolved; null when there is none. An end already past
 * counts: its item is waiting for `passTime`, which happens when a timer runs a moment before the wall clock reaches
 * the end and the end passes before the next run is planned.
 */
export function nextMeetingEnd(db: Db): Date | null {
  const rows = db.prepare("select meeting from attention_items where meeting is not null and state != 'resolved'").all() as Array<{ meeting: string }>;
  const ends = rows.map((r) => Date.parse(json<{ end?: string }>(r.meeting, {}).end ?? "")).filter((t) => Number.isFinite(t));
  return ends.length ? new Date(Math.min(...ends)) : null;
}

/** Store each row's state as its record gives it at `now`, where the row held another. Returns the keys it corrected. */
function rederive(db: Db, rows: readonly ItemRow[], now: string): string[] {
  const stale = rows
    .map((row) => ({ row, rec: recordOfRow(row) }))
    .filter(({ row, rec }) => {
      const d = deriveState(rec.item, rec.decision, now);
      return d.state !== row.state || d.snoozeUntil !== (row.snooze_until ?? null) || d.decidedFingerprint !== (row.decided_fingerprint ?? null);
    });
  if (!stale.length) return [];
  tx(db, () => {
    for (const { rec } of stale) storeRecord(db, rec, now);
  });
  return stale.map(({ rec }) => rec.key);
}

/** Forget an item another Machine deleted. Returns whether it was here. */
export function forgetItem(db: Db, key: string): boolean {
  return Number(db.prepare("delete from attention_items where item_key = ?").run(key).changes) > 0;
}

function resolveRows(db: Db, rows: readonly ItemRow[], ctx: InboxContext): string[] {
  const now = ctx.now();
  tx(db, () => {
    for (const r of rows) {
      const rec = recordOfRow(r);
      storeRecord(db, { ...rec, item: { ...rec.item, resolvedAt: now, updatedAt: now, machine: ctx.machine() } }, now);
    }
  });
  return rows.map((r) => r.item_key);
}

/** A disconnected source no longer reports its items: resolve the ones still waiting. Returns their keys. */
export function resolveConnection(db: Db, connectionId: string, ctx: InboxContext = SYSTEM): string[] {
  const rows = db.prepare("select * from attention_items where connection_id = ? and state in ('open','snoozed')").all(connectionId) as unknown as ItemRow[];
  return resolveRows(db, rows, ctx);
}

/** Resolve items whose cause is gone, by key. Returns the keys of the items it resolved. */
export function resolveItems(db: Db, keys: readonly string[], ctx: InboxContext = SYSTEM): string[] {
  const rows = keys.map((k) => rowByKey(db, k)).filter((r): r is ItemRow => r !== undefined && r.resolved_at === null);
  return resolveRows(db, rows, ctx);
}

/** Delete a disconnected source's items, as the owner asked. Returns their keys. */
export function deleteConnection(db: Db, connectionId: string): string[] {
  const keys = (db.prepare("select item_key from attention_items where connection_id = ?").all(connectionId) as Array<{ item_key: string }>).map((r) => r.item_key);
  db.prepare("delete from attention_items where connection_id = ?").run(connectionId);
  return keys;
}

export function toCandidate(c: AttentionCandidate, obs: { fingerprintParts: Array<string | number | boolean | null>; url?: string; title: string; occurredAt?: string }, sourceKind: string, connectionId: string | null, observedAt: string): CandidateWithSource {
  return {
    ...c,
    sourceKind,
    connectionId,
    fingerprint: fingerprint([...obs.fingerprintParts, ...(c.extraFingerprint ?? [])]),
    evidence: [{ label: obs.title, ...(c.url || obs.url ? { url: c.url ?? obs.url } : {}), observedAt }],
  };
}
