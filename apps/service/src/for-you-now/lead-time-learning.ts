import { MEETING_PREP_REASON, type AttentionItemView } from "@attache/contracts";
import type { InboxDecisionKind } from "../attention/inbox-record.ts";
import type { Logger } from "../core/log.ts";
import type { InteractionHistory } from "./interaction-history.ts";
import type { LearnedLeadTimes } from "./learned-lead-times.ts";

export interface LeadTimeLearningDeps {
  history: InteractionHistory;
  learned: LearnedLeadTimes;
  log: Logger;
  /** Open Dashboards ask For you now and its settings again. */
  changed: () => void;
}

/**
 * Adaptive For you now on this Machine (spec #112): the interaction history it keeps, and the meeting prep lead time
 * it learns from it. Every step is on its own and never throws: For you now goes on with the lead time in force, and a
 * decision already made stands.
 */
export class LeadTimeLearning {
  private readonly d: LeadTimeLearningDeps;

  constructor(deps: LeadTimeLearningDeps) {
    this.d = deps;
  }

  /**
   * Run the meeting prep learning rule and keep the waiting learned lead time in step, then tell open Dashboards to
   * ask again: when the offer changed, or always when the caller already changed something they show (`changed`).
   */
  refresh(opts: { changed?: boolean } = {}): void {
    let offerChanged = false;
    try {
      offerChanged = this.d.learned.refresh();
    } catch (e) {
      this.d.log.warn("Could not run the meeting prep lead time rule", { error: (e as Error).message });
    }
    if (offerChanged || opts.changed) this.d.changed();
  }

  /** A lead time another Machine changed arrived: note a Reset or a value set by hand there. */
  notePulled(): void {
    try {
      this.d.learned.notePulledLeadTime();
    } catch (e) {
      this.d.log.warn("Could not note the lead time another Machine changed", { error: (e as Error).message });
    }
  }

  /** Record an Inbox decision this Machine just made, and after a meeting prep decision run the lead time rule. */
  recordDecision(item: AttentionItemView, decision: InboxDecisionKind): void {
    let recorded;
    try {
      recorded = this.d.history.recordDecision(item, decision);
    } catch (e) {
      this.d.log.warn("Could not record a decision in the interaction history", { itemKey: item.key, decision, error: (e as Error).message });
      return;
    }
    if (recorded?.reason === MEETING_PREP_REASON) this.refresh();
  }

  /**
   * Housekeeping: mark occurrences that passed with no decision, forget events past the history's 90 days and old
   * rejections and hand changes of the lead time, each on its own so one failing does not skip the others.
   */
  housekeep(): void {
    const steps: Array<[() => void, string]> = [
      [() => this.d.history.expirePassed(), "Could not mark passed Heads-ups in the interaction history"],
      [() => this.d.history.forgetOld(), "Could not delete old events from the interaction history"],
      [() => this.d.learned.forgetOld(), "Could not delete old rejections and hand changes of the lead time"],
    ];
    for (const [step, failed] of steps) {
      try {
        step();
      } catch (e) {
        this.d.log.warn(failed, { error: (e as Error).message });
      }
    }
    this.refresh();
  }
}
