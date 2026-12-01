import { randomUUID } from "node:crypto";
import { LeadTimeObservation, MINUTE_MS, type LearnedLeadTime } from "@attache/contracts";
import { z } from "zod";
import { tx, type Db } from "../core/db.ts";
import type { Clock } from "../replication/clock.ts";
import type { PreferenceStore } from "../preferences/store.ts";
import { effectiveLeadTime, saveLeadTime } from "../preferences/lead-time.ts";
import type { InteractionHistory } from "./interaction-history.ts";
import { learnLeadTime, LEARN_WINDOW_DAYS, type LeadTimeRejection } from "./learn-lead-time.ts";

const WINDOW_MS = LEARN_WINDOW_DAYS * 24 * 60 * MINUTE_MS;
const Evidence = z.array(LeadTimeObservation).min(1);

export interface LearnedLeadTimesDeps {
  db: Db;
  clock: Clock;
  history: InteractionHistory;
  preferences: PreferenceStore;
  /** Whether Adaptive For you now is on: off, nothing is offered. */
  featureOn: () => boolean;
}

/** `use` or `reject` named an offer that is not waiting (another Dashboard decided it, or it was withdrawn). */
export class UnknownLearnedLeadTimeError extends Error {
  constructor() {
    super("That learned lead time is no longer waiting.");
  }
}

interface OfferRow {
  offer_id: string;
  minutes: number;
  evidence: string;
  offered_at: string;
}

/**
 * The learned lead time waiting for review on this Machine, at most one, and the owner's rejections and hand changes
 * the learning rule reads. All Machine-local, like the history the offer came from: none of it is in the data folder.
 */
export class LearnedLeadTimes {
  private readonly d: LearnedLeadTimesDeps;

  constructor(deps: LearnedLeadTimesDeps) {
    this.d = deps;
  }

  private now(): Date {
    return this.d.clock.now();
  }

  /** The offer waiting for review, or null. */
  waiting(): LearnedLeadTime | null {
    const row = this.d.db.prepare("select offer_id, minutes, evidence, offered_at from learned_lead_time where id = 1").get() as OfferRow | undefined;
    if (!row) return null;
    return { id: row.offer_id, minutes: row.minutes, evidence: Evidence.parse(JSON.parse(row.evidence)), offeredAt: row.offered_at };
  }

  /**
   * Run the learning rule and keep the waiting offer in step: a new value replaces it, the same value keeps its id
   * (so a Use it in flight still names it) with the newest evidence, and it is withdrawn once the lead time in force
   * equals it (approved on another Machine), while the lead time is set by hand, or while recording is off. Otherwise
   * an offer stays until the owner decides it, even after its evidence ages. Returns whether the offer changed.
   */
  refresh(): boolean {
    const current = this.waiting();
    if (!this.d.featureOn() || !this.d.history.learningOn()) return this.withdraw();
    const lead = effectiveLeadTime(this.d.preferences);
    const offer = learnLeadTime({ history: this.d.history.events(), now: this.now(), lead, handChanges: this.handChanges(), rejections: this.rejections() });
    if (!offer) return current !== null && (current.minutes === lead.minutes || lead.source === "set") ? this.withdraw() : false;
    const evidence = JSON.stringify(offer.evidence);
    if (current?.minutes === offer.minutes) {
      if (JSON.stringify(current.evidence) === evidence) return false;
      this.d.db.prepare("update learned_lead_time set evidence = ? where id = 1").run(evidence);
      return true;
    }
    this.d.db
      .prepare("insert or replace into learned_lead_time (id, offer_id, minutes, evidence, offered_at) values (1, ?, ?, ?, ?)")
      .run(randomUUID(), offer.minutes, evidence, this.now().toISOString());
    return true;
  }

  /** Withdraw the waiting offer, if any. Returns whether there was one. */
  withdraw(): boolean {
    return Number(this.d.db.prepare("delete from learned_lead_time").run().changes) > 0;
  }

  /** Use it: save the offered value as the learned Preference, with its evidence, and end the offer. */
  use(id: string): LearnedLeadTime {
    const offer = this.named(id);
    saveLeadTime(this.d.preferences, { minutes: offer.minutes, source: "learned", learnedFrom: offer.evidence });
    this.withdraw();
    return offer;
  }

  /** Reject: keep the lead time in force, and remember the value so the rule offers it again only on newer evidence. */
  reject(id: string): LearnedLeadTime {
    const offer = this.named(id);
    tx(this.d.db, () => {
      this.d.db.prepare("insert into lead_time_rejections (minutes, at) values (?, ?)").run(offer.minutes, this.now().toISOString());
      this.withdraw();
    });
    return offer;
  }

  /** The owner set or reset the lead time by hand: a contradiction for the rule's window, and the end of any offer. */
  noteHandChange(): void {
    tx(this.d.db, () => {
      this.d.db.prepare("insert into lead_time_hand_changes (at) values (?)").run(this.now().toISOString());
      this.withdraw();
    });
  }

  /** Housekeeping: rejections and hand changes older than the rule's window no longer change what it offers. */
  forgetOld(): number {
    const cutoff = new Date(this.now().getTime() - WINDOW_MS).toISOString();
    const rejections = this.d.db.prepare("delete from lead_time_rejections where at < ?").run(cutoff).changes;
    const changes = this.d.db.prepare("delete from lead_time_hand_changes where at < ?").run(cutoff).changes;
    return Number(rejections) + Number(changes);
  }

  private named(id: string): LearnedLeadTime {
    const offer = this.waiting();
    if (!offer || offer.id !== id) throw new UnknownLearnedLeadTimeError();
    return offer;
  }

  private rejections(): LeadTimeRejection[] {
    return this.d.db.prepare("select minutes, at from lead_time_rejections").all() as unknown as LeadTimeRejection[];
  }

  private handChanges(): string[] {
    return (this.d.db.prepare("select at from lead_time_hand_changes").all() as { at: string }[]).map((r) => r.at);
  }
}
