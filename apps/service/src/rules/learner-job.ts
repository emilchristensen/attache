import { conditionsText, conditionsWords, parseConditions, type LearnedRule, type RuleProposalItem, type RuleSource } from "@attache/contracts";
import type { Inbox } from "../attention/inbox.ts";
import type { Db } from "../core/db.ts";
import type { Logger } from "../core/log.ts";
import type { JobQueue } from "../jobs/queue.ts";
import type { Proposals } from "../memory/proposals.ts";
import type { ModelProvider } from "../models/providers.ts";
import { learnedRuleKey, learnRules, stillSupported, LEARNER_MIN_DECISIONS, LEARNER_WINDOW_DAYS, type LearnedCandidate, type LearnedRuleRef, type LearnerDecision } from "./learner.ts";
import { askAboutLearnedRule, readLearnedRuleAnswer } from "./learner-model.ts";
import type { RuleFacts } from "./observation-facts.ts";
import { previewRule } from "./preview.ts";
import { ruleNoteFacts } from "./rule-note.ts";
import type { RuleSet } from "./rule-set.ts";

export const RULE_LEARNER_JOB = "rule-learner";
/** Who a learned rule's Proposal says proposed it. */
export const RULE_LEARNER = "rule learner";

export interface RuleLearnerDeps {
  db: Db;
  inbox: Inbox;
  rules: RuleSet;
  proposals: Proposals;
  jobs: JobQueue;
  log: Logger;
  model: () => Promise<ModelProvider | null>;
  /** Rules are learned where Connections are read: the Reader. */
  isReader: () => boolean;
  /**
   * Whether this Machine may propose rules now: a data folder is open, the Brain format lets it write rules (ADR 0008)
   * and Proposals are on (Saving to memory).
   */
  mayPropose: () => boolean;
  /** A Proposal was made: open Dashboards ask Approvals and the Decision count again. */
  onProposed: () => void;
  now: () => Date;
}

/**
 * The rule learner job (spec #158): on the Reader, after each Not for me and in housekeeping, it works out the wider
 * Noise rules the owner's Not for me decisions point to (`learner.ts`), asks the model for each one's plain words and
 * whether the owner's reasons agree, and makes a Proposal of each the model does not say they contradict. It reads the
 * Not for me rule notes and the Inbox records they closed, never the interaction history. Without a model it does
 * nothing.
 *
 * A candidate the model answered for is not asked about again while the same decisions stand behind it, so
 * housekeeping does not ask the model every half minute; a new decision behind it asks again.
 */
export class RuleLearner {
  private readonly d: RuleLearnerDeps;
  /** Each candidate the model answered for (or that could not be proposed), with the decisions it stood on then. */
  private readonly answered = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: RuleLearnerDeps) {
    this.d = deps;
  }

  /**
   * Withdraw waiting learned rules that lost their support, and queue a learner run when there is a candidate the
   * model has not answered for. Never throws.
   */
  async nudge(): Promise<void> {
    try {
      if (!this.mayLearn()) return;
      this.withdrawUnsupported();
      if (!(await this.d.model()) || !this.fresh().length) return;
      if (this.d.jobs.list({ status: ["queued"], kind: RULE_LEARNER_JOB, limit: 1 }).length) return;
      this.d.jobs.create({ kind: RULE_LEARNER_JOB, title: "Learn Noise rules from Not for me", input: {}, maxAttempts: 1 });
    } catch (e) {
      this.d.log.warn("Could not look for rules to learn from Not for me", { error: (e as Error).message });
    }
  }

  /** The job: one run at a time, so two runs never propose the same rule. */
  run(signal?: AbortSignal): Promise<{ proposed: number; contradicted: number }> {
    const next = this.queue.then(() => this.learn(signal));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async learn(signal?: AbortSignal): Promise<{ proposed: number; contradicted: number }> {
    const out = { proposed: 0, contradicted: 0 };
    if (!this.mayLearn()) return out;
    this.withdrawUnsupported();
    const model = await this.d.model();
    if (!model) return out;
    for (const candidate of this.fresh()) {
      signal?.throwIfAborted();
      const words = this.d.rules.rules();
      const question = {
        plainWords: conditionsWords(candidate.source, candidate.conditions),
        decisions: candidate.decisions.map((d) => words.find((r) => r.id === d.rule.id)?.words ?? d.rule.words),
        reasons: candidate.decisions.flatMap((d) => (d.reason ? [d.reason] : [])),
      };
      const answer = readLearnedRuleAnswer(await askAboutLearnedRule(model, question, signal));
      this.answered.set(key(candidate), support(candidate));
      if (!answer) {
        this.d.log.warn("The model's answer about a learned rule could not be read; it is not proposed", { rule: question.plainWords });
        continue;
      }
      if (!answer.agrees) {
        this.d.log.info("The owner's reasons contradict a learned rule; it is not proposed", { rule: question.plainWords });
        out.contradicted++;
        continue;
      }
      try {
        this.propose(candidate, answer.words, question.reasons);
        out.proposed++;
      } catch (e) {
        this.d.log.warn("Could not propose a learned rule", { rule: question.plainWords, error: (e as Error).message });
      }
    }
    if (out.proposed) this.d.onProposed();
    return out;
  }

  private mayLearn(): boolean {
    return this.d.isReader() && this.d.mayPropose();
  }

  /** The candidates now, less those the model already answered for with the same decisions behind them. */
  private fresh(): LearnedCandidate[] {
    return this.candidates().filter((c) => this.answered.get(key(c)) !== support(c));
  }

  /**
   * Withdraw each learned rule waiting in Approvals that fewer than `LEARNER_MIN_DECISIONS` decisions support now, as
   * after an Undo of Not for me. Proposals are read only while one waits, since housekeeping asks every half minute.
   */
  private withdrawUnsupported(): void {
    if (!this.d.proposals.count("proposed")) return;
    const waiting = this.d.proposals.list({ statuses: ["proposed"], limit: 10_000 }).filter((p) => p.rule);
    if (!waiting.length) return;
    const decisions = this.decisions();
    let withdrawn = 0;
    for (const p of waiting) {
      const conditions = parseConditions(p.rule!.source, p.rule!.conditionsText);
      if (!conditions.ok || stillSupported(decisions, { source: p.rule!.source, conditions: conditions.conditions }, this.d.now())) continue;
      if (this.d.proposals.withdraw(p.id, `fewer than ${LEARNER_MIN_DECISIONS} Not for me decisions support it now`)) withdrawn++;
    }
    if (withdrawn) this.d.onProposed();
  }

  /** What the pure learner makes of the Not for me rule notes, the items they closed and the learned rules already decided. */
  candidates(): LearnedCandidate[] {
    const rules = this.d.rules.rules();
    const decisions = this.decisions();
    // Housekeeping asks every half minute: with too few decisions there is nothing to learn, so Proposals are not read.
    if (decisions.length < LEARNER_MIN_DECISIONS) return [];
    const learned = this.d.proposals.list({ statuses: ["proposed", "applied", "rejected"], limit: 10_000 }).flatMap((p) => {
      const conditions = p.rule ? parseConditions(p.rule.source, p.rule.conditionsText) : null;
      return p.rule && conditions?.ok ? [{ status: p.status, at: p.decidedAt, ref: { source: p.rule.source, conditions: conditions.conditions } satisfies LearnedRuleRef }] : [];
    });
    return learnRules({
      decisions,
      rules,
      decided: learned.flatMap((l) => (l.status !== "proposed" && l.at ? [{ ...l.ref, at: l.at }] : [])),
      waiting: learned.flatMap((l) => (l.status === "proposed" ? [l.ref] : [])),
      now: this.d.now(),
    });
  }

  /** Every Not for me decision: the rule note it made, when, why, and the items it closed (never the interaction history). */
  private decisions(): LearnerDecision[] {
    const records = this.d.inbox.records();
    return this.d.rules.rules().flatMap((rule): LearnerDecision[] => {
      if (rule.kind !== "noise" || rule.origin.kind !== "not_for_me") return [];
      const closed = records.filter((r) => r.decision?.decision === "not_for_me" && r.decision.rule?.id === rule.id);
      const at = closed.map((r) => r.decision!.at).sort()[0] ?? (rule.origin.date ? `${rule.origin.date}T00:00:00.000Z` : null);
      if (!at) return [];
      return [
        {
          rule: { id: rule.id, words: rule.words, source: rule.source, conditions: rule.conditions },
          at,
          reason: rule.reason,
          items: closed.flatMap((r) => (r.item.facts ? [{ facts: r.item.facts as RuleFacts, subject: r.item.title, from: fromFacts(rule.source, r.item.facts) }] : [])),
        },
      ];
    });
  }

  private propose(candidate: LearnedCandidate, words: string, reasons: readonly string[]): void {
    const { source, conditions } = candidate;
    const n = candidate.decisions.length;
    const decisions = candidate.decisions.map((d) => ({
      source,
      from: d.items[0]?.from ?? null,
      subject: d.items[0]?.subject ?? d.rule.words,
      at: d.at,
      rule: d.rule.words,
    }));
    const rule: LearnedRule = {
      source,
      conditionsText: conditionsText(source, conditions),
      plainWords: conditionsWords(source, conditions),
      decisions,
      preview: previewRule(this.d.db, this.d.now(), { kind: "noise", source, conditions }),
    };
    const item: RuleProposalItem = {
      action: "create",
      type: "rule",
      title: words,
      facts: ruleNoteFacts({ kind: "noise", source, conditions, origin: "learned", reason: learnedReason(n, reasons) }),
      notes: ["Learned from these Not for me decisions:", ...decisions.map((d) => `- ${d.at.slice(0, 10)}: “${d.subject}”${d.from ? ` from ${d.from}` : ""} (${d.rule})`)].join("\n"),
    };
    this.d.proposals.proposeItems([item], { reason: `${n} of your Not for me decisions in the last ${LEARNER_WINDOW_DAYS} days point the same way: ${rule.plainWords}.`, source: null, proposedBy: RULE_LEARNER, rule });
  }
}

const key = (c: LearnedCandidate) => learnedRuleKey(c);
const support = (c: LearnedCandidate) => c.decisions.map((d) => d.rule.id).sort().join("\n");

function learnedReason(n: number, reasons: readonly string[]): string {
  const line = `Learned from ${n} Not for me decisions${reasons.length ? `: ${reasons.join("; ")}` : ""}`;
  return line.length > 1000 ? `${line.slice(0, 999)}…` : line;
}

/** Who or where an item came from, by its facts, as the caught list names it: the sender, channel, repository and so on. */
function fromFacts(source: RuleSource, facts: Record<string, unknown>): string | null {
  const shown = (field: string): string | null => {
    const v = facts[field];
    if (typeof v === "string") return v || null;
    return Array.isArray(v) && typeof v.at(-1) === "string" ? (v.at(-1) as string) : null;
  };
  // A direct message's channel is the conversation with one person: it came from that person.
  const fields: Record<RuleSource, string[]> = { gmail: ["sender"], slack: facts.dm === true ? ["person"] : ["channel", "person"], github: ["repository"], jira: ["project"], confluence: ["space"], gcal: ["organiser"] };
  return fields[source].map(shown).find((v) => v !== null) ?? null;
}
