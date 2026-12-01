import type { Inbox } from "../attention/inbox.ts";
import { getItem } from "../attention/item-view.ts";
import type { ConnectionRecord } from "../connectors/types.ts";
import type { Db } from "../core/db.ts";
import type { Logger } from "../core/log.ts";
import type { JobQueue } from "../jobs/queue.ts";
import type { Proposals } from "../memory/proposals.ts";
import type { MemoryStore } from "../memory/store.ts";
import type { ModelProvider } from "../models/providers.ts";
import { RULES_BRAIN_FORMAT } from "../replication/brain-format.ts";
import type { Clock } from "../replication/clock.ts";
import type { Replication } from "../replication/replication.ts";
import { CaughtList } from "./caught-list.ts";
import { RuleLearner } from "./learner-job.ts";
import { NotForMe } from "./not-for-me.ts";
import { RuleSet } from "./rule-set.ts";
import type { RulesGate } from "./rules-gate.ts";
import { TypedRules } from "./typed.ts";

/**
 * The gate every rule writer asks (ADR 0008): rules may be written while a data folder is open and the Brain format
 * lets this Machine write them; a write with Replication off is recorded, so switching it on again sends nothing an
 * older Machine cannot read.
 */
export function createRulesGate(d: { dataRoot: () => string | null; replication: Pick<Replication, "mayWriteFormat" | "noteFormatWritten"> }): RulesGate {
  return {
    writable: () => d.dataRoot() !== null && d.replication.mayWriteFormat(RULES_BRAIN_FORMAT),
    wrote: () => d.replication.noteFormatWritten(RULES_BRAIN_FORMAT),
  };
}

export interface RulePartsDeps {
  db: Db;
  log: Logger;
  clock: Clock;
  memory: MemoryStore;
  inbox: Inbox;
  proposals: Proposals;
  jobs: JobQueue;
  gate: RulesGate;
  model: () => Promise<ModelProvider | null>;
  connections: () => readonly ConnectionRecord[];
  /** Rules run, and are learned, where Connections are read: the Reader. */
  isReader: () => boolean;
  /** Saving to memory is on, so Proposals are: the learner proposes only then. */
  proposalsOn: () => boolean;
  emit: (type: "rules.changed" | "memory.changed") => void;
}

/** Noise and Signal rules (spec #158, ADR 0009), wired together: what the service holds and runs for them. */
export interface RuleParts {
  /** The rules in force, read from the Brain's Rules area. */
  rules: RuleSet;
  /** What rules matched in this Machine's Source refreshes in the last 7 days; never in the Brain. */
  caught: CaughtList;
  /** Not for me: a Noise rule from an Inbox item, and its Undo. */
  notForMe: NotForMe;
  /** Typed rules: a rule drafted by the model from the owner's words, previewed, then saved. */
  typedRules: TypedRules;
  /** The rule learner: wider Noise rules the owner's Not for me decisions point to, proposed for the owner to accept. */
  ruleLearner: RuleLearner;
  /** Housekeeping for rules: the caught list forgets what is older than 7 days, and the learner looks again. */
  housekeep(): void;
}

export function createRuleParts(d: RulePartsDeps): RuleParts {
  const rules = new RuleSet({ dataRoot: () => d.memory.dataRoot, log: d.log, onChange: () => d.emit("rules.changed") });
  // Whatever changed the index (a rule saved here, a note edited by hand, a note another Machine's Replication brought
  // and `onPulled` re-indexed), the rules are read again before the next observation meets them.
  d.memory.indexer.onChange(() => rules.reload());
  const caught = new CaughtList(d.db, d.clock);
  const notForMe = new NotForMe({ inbox: d.inbox, memory: d.memory, rules, log: d.log, gate: d.gate, item: (id) => getItem(d.db, id, { notForMe: d.gate.writable() }) });
  const typedRules = new TypedRules({ db: d.db, memory: d.memory, rules, model: d.model, connections: d.connections, gate: d.gate, now: () => d.clock.now() });
  const ruleLearner = new RuleLearner({
    db: d.db,
    inbox: d.inbox,
    rules,
    proposals: d.proposals,
    jobs: d.jobs,
    log: d.log,
    model: d.model,
    isReader: d.isReader,
    mayPropose: () => d.gate.writable() && d.proposalsOn(),
    onProposed: () => d.emit("memory.changed"),
    now: () => d.clock.now(),
  });
  const housekeep = () => {
    try {
      caught.forgetOld();
    } catch (e) {
      d.log.warn("Could not delete old entries from the caught list", { error: (e as Error).message });
    }
    void ruleLearner.nudge();
  };
  return { rules, caught, notForMe, typedRules, ruleLearner, housekeep };
}
