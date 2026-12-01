import type { CaughtEntry, RuleSource } from "@attache/contracts";
import { type Db, placeholders, tx } from "../core/db.ts";
import { redact } from "../core/log.ts";
import type { Clock } from "../replication/clock.ts";

/** How long the caught list keeps what a rule matched, counted from the last Source refresh that matched it. */
export const CAUGHT_KEPT_DAYS = 7;
const KEPT_MS = CAUGHT_KEPT_DAYS * 24 * 60 * 60_000;

/** One observation a rule matched (a Noise rule kept it out, or a Signal rule brought it forward), as intake hands it over. */
export interface Caught {
  connectionId: string;
  kind: string;
  externalId: string;
  ruleId: string;
  source: RuleSource;
  from: string | null;
  subject: string;
  url: string | null;
  occurredAt: string | null;
}

interface Row {
  rule_id: string;
  source: string;
  sender: string | null;
  subject: string;
  url: string | null;
  occurred_at: string | null;
  caught_at: string;
}

/**
 * The caught list: what rules matched in this Machine's Source refreshes in the
 * last 7 days (what Noise rules kept out, what Signal rules brought forward), so
 * the Audit can show what each rule does. It lives in
 * the service database only: never in the data folder, never indexed, never
 * replicated and never sent to a model. Only the subject, sender or channel and
 * link are kept, never a body.
 */
export class CaughtList {
  private readonly db: Db;
  private readonly clock: Clock;

  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  record(entries: readonly Caught[]): void {
    if (!entries.length) return;
    const now = this.clock.now().toISOString();
    const upsert = this.db.prepare(
      `insert into caught_observations (connection_id, kind, external_id, rule_id, source, sender, subject, url, occurred_at, first_caught_at, caught_at)
       values (?,?,?,?,?,?,?,?,?,?,?)
       on conflict(connection_id, kind, external_id) do update set rule_id = excluded.rule_id, source = excluded.source, sender = excluded.sender,
         subject = excluded.subject, url = excluded.url, occurred_at = excluded.occurred_at, caught_at = excluded.caught_at`,
    );
    tx(this.db, () => {
      for (const e of entries) upsert.run(e.connectionId, e.kind, e.externalId, e.ruleId, e.source, e.from, redact(e.subject), e.url, e.occurredAt, now, now);
    });
  }

  /** What each of the given rules matched, newest first: the last 7 days, as housekeeping keeps it. */
  byRule(ruleIds: readonly string[]): Map<string, CaughtEntry[]> {
    const out = new Map<string, CaughtEntry[]>(ruleIds.map((id) => [id, []]));
    if (!ruleIds.length) return out;
    const rows = this.db
      .prepare(`select rule_id, source, sender, subject, url, occurred_at, caught_at from caught_observations where rule_id in (${placeholders(ruleIds)}) order by coalesce(occurred_at, caught_at) desc`)
      .all(...ruleIds) as unknown as Row[];
    for (const r of rows) out.get(r.rule_id)?.push({ ruleId: r.rule_id, source: r.source as RuleSource, from: r.sender, subject: r.subject, url: r.url, at: r.occurred_at ?? r.caught_at, caughtAt: r.caught_at });
    return out;
  }

  /** Housekeeping: delete what no Source refresh matched for 7 days. Returns how many entries went. */
  forgetOld(): number {
    const before = new Date(this.clock.now().getTime() - KEPT_MS).toISOString();
    return Number(this.db.prepare("delete from caught_observations where caught_at < ?").run(before).changes);
  }
}
