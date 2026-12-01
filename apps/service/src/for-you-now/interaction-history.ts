import { headsUpOccurrenceId, type AttentionItemView, type HeadsUpInteraction, type HeadsUpInteractionInput, type InteractionEvent } from "@attache/contracts";
import { tx, type Db } from "../core/db.ts";
import type { Clock } from "../replication/clock.ts";
import type { InboxDecisionKind } from "../attention/inbox-record.ts";

/** How long this Machine keeps an interaction: housekeeping deletes older events, so no long record of habits stays. */
export const INTERACTION_HISTORY_KEEP_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const MEETING_PREP = "meeting-prep";

/** The decisions that are evidence, by the history's word for them; reopening is not one. */
const DECISION_EVENTS: Partial<Record<InboxDecisionKind, InteractionEvent>> = { start: "started", snooze: "snoozed", done: "done", dismiss: "dismissed" };
const ENDING_EVENTS = "('started', 'snoozed', 'done', 'dismissed', 'expired')";

export interface InteractionHistoryDeps {
  db: Db;
  clock: Clock;
  /** Whether Adaptive For you now is on: off, nothing is recorded. */
  featureOn: () => boolean;
  /** The meeting prep lead time in force now, to tell whether a meeting prep decision was made inside For you now. */
  meetingPrepLeadMs: () => number;
}

interface Row {
  occurrence_id: string;
  item_key: string;
  reason: string;
  event: InteractionEvent;
  at: string;
  visible_ms: number | null;
  about: string | null;
  ends_at: string | null;
  in_for_you_now: number | null;
}

const utc = (value: string) => new Date(Date.parse(value)).toISOString();

/**
 * This Machine's interaction history: what the owner did with each Heads-up occurrence. It lives in the service
 * database only, never in the data folder, so it is never indexed, never replicated and never sent to a model.
 * Nothing is recorded while Adaptive For you now or the Learn my timing switch is off.
 */
export class InteractionHistory {
  private readonly d: InteractionHistoryDeps;

  constructor(deps: InteractionHistoryDeps) {
    this.d = deps;
  }

  /** The Learn my timing switch on this Machine; on until the owner switches it off. */
  learningOn(): boolean {
    const row = this.d.db.prepare("select learning from for_you_now_machine where id = 1").get() as { learning: number } | undefined;
    return row === undefined || row.learning === 1;
  }

  setLearning(on: boolean): void {
    this.d.db
      .prepare("insert into for_you_now_machine (id, learning, updated_at) values (1, ?, ?) on conflict(id) do update set learning = excluded.learning, updated_at = excluded.updated_at")
      .run(on ? 1 : 0, this.now().toISOString());
  }

  private recording(): boolean {
    return this.d.featureOn() && this.learningOn();
  }

  private now(): Date {
    return this.d.clock.now();
  }

  /** Store what a Dashboard saw, all or nothing. Returns how many events it kept: none while recording is off. */
  recordClientEvents(events: readonly HeadsUpInteractionInput[]): number {
    if (!this.recording() || !events.length) return 0;
    return tx(this.d.db, () => {
      for (const e of events) this.insert({ occurrenceId: e.occurrenceId, itemKey: e.itemKey, reason: e.reason, event: e.event, at: utc(e.at), visibleMs: e.visibleMs ?? null, about: null, endsAt: e.endsAt ? utc(e.endsAt) : null, inForYouNow: null });
      return events.length;
    });
  }

  /**
   * Record an Inbox decision against the occurrence current for its item: for meeting prep, the meeting's, whether
   * or not For you now showed it yet; otherwise the newest occurrence this Machine showed whose reason has not ended.
   * Returns the event, or null when there is nothing to record.
   */
  recordDecision(item: AttentionItemView, decision: InboxDecisionKind): HeadsUpInteraction | null {
    const event = DECISION_EVENTS[decision];
    if (!event || !this.recording()) return null;
    const at = this.now().toISOString();
    const current = item.kind === "meeting_prep" && item.meeting ? this.meetingOccurrence(item, at) : this.shownOccurrence(item.key, at);
    if (!current) return null;
    const recorded = { ...current, event, at, visibleMs: null };
    this.insert(recorded);
    return recorded;
  }

  private meetingOccurrence(item: AttentionItemView, at: string): Omit<HeadsUpInteraction, "event" | "at" | "visibleMs"> {
    const start = Date.parse(item.meeting!.start);
    const end = Date.parse(item.meeting!.end);
    const now = Date.parse(at);
    const about = utc(item.meeting!.start);
    return {
      occurrenceId: headsUpOccurrenceId({ itemKey: item.key, reason: MEETING_PREP, about }),
      itemKey: item.key,
      reason: MEETING_PREP,
      about,
      endsAt: utc(item.meeting!.end),
      inForYouNow: now >= start - this.d.meetingPrepLeadMs() && now < end,
    };
  }

  private shownOccurrence(itemKey: string, at: string): Omit<HeadsUpInteraction, "event" | "at" | "visibleMs"> | null {
    const row = this.d.db
      .prepare(
        `select occurrence_id, reason, ends_at from heads_up_interactions s
         where s.item_key = ? and s.event = 'shown' and (s.ends_at is null or s.ends_at > ?)
           and not exists (select 1 from heads_up_interactions x where x.occurrence_id = s.occurrence_id and x.event = 'expired')
         order by s.at desc, s.id desc limit 1`,
      )
      .get(itemKey, at) as Pick<Row, "occurrence_id" | "reason" | "ends_at"> | undefined;
    return row ? { occurrenceId: row.occurrence_id, itemKey, reason: row.reason, about: null, endsAt: row.ends_at, inForYouNow: true } : null;
  }

  /**
   * Housekeeping: mark every occurrence that was shown, whose reason has ended and that has no decision as expired,
   * at the moment it ended. Returns how many it marked.
   */
  expirePassed(): number {
    if (!this.recording()) return 0;
    const r = this.d.db
      .prepare(
        `insert into heads_up_interactions (occurrence_id, item_key, reason, event, at, ends_at)
         select s.occurrence_id, s.item_key, s.reason, 'expired', s.ends_at, s.ends_at from heads_up_interactions s
         where s.event = 'shown' and s.ends_at is not null and s.ends_at <= ?
           and s.id = (select min(f.id) from heads_up_interactions f where f.occurrence_id = s.occurrence_id and f.event = 'shown')
           and not exists (select 1 from heads_up_interactions x where x.occurrence_id = s.occurrence_id and x.event in ${ENDING_EVENTS})`,
      )
      .run(this.now().toISOString());
    return Number(r.changes);
  }

  /** Housekeeping: delete events older than the history keeps, whether or not recording is on now. */
  forgetOld(): number {
    const cutoff = new Date(this.now().getTime() - INTERACTION_HISTORY_KEEP_DAYS * DAY_MS).toISOString();
    return Number(this.d.db.prepare("delete from heads_up_interactions where at < ?").run(cutoff).changes);
  }

  /** Clear history: delete every event on this Machine. Returns how many it removed. */
  clear(): number {
    return Number(this.d.db.prepare("delete from heads_up_interactions").run().changes);
  }

  /** Every event, oldest first: what the learning module reads and `GET /for-you-now/interactions` answers. */
  events(): HeadsUpInteraction[] {
    const rows = this.d.db.prepare("select * from heads_up_interactions order by at, id").all() as unknown as Row[];
    return rows.map((r) => ({
      occurrenceId: r.occurrence_id,
      itemKey: r.item_key,
      reason: r.reason,
      event: r.event,
      at: r.at,
      visibleMs: r.visible_ms,
      about: r.about,
      endsAt: r.ends_at,
      inForYouNow: r.in_for_you_now === null ? null : r.in_for_you_now === 1,
    }));
  }

  private insert(e: HeadsUpInteraction): void {
    this.d.db
      .prepare("insert into heads_up_interactions (occurrence_id, item_key, reason, event, at, visible_ms, about, ends_at, in_for_you_now) values (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(e.occurrenceId, e.itemKey, e.reason, e.event, e.at, e.visibleMs, e.about, e.endsAt, e.inForYouNow === null ? null : e.inForYouNow ? 1 : 0);
  }
}
