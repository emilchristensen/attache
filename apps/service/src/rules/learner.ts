import { conditionsText, RULE_FIELDS, RULE_SPECIFICITY, type RuleCondition, type RuleSource } from "@attache/contracts";
import { matchFacts, type MatchableRule } from "./matcher.ts";
import type { RuleFacts } from "./observation-facts.ts";

/**
 * The rule learner's candidates (spec #158, "The rule learner"), pure: from the owner's recent Not for me decisions,
 * the wider Noise rules they point to.
 *
 * A candidate is one condition from the vocabulary, wider than the item itself, that the items of at least
 * `LEARNER_MIN_DECISIONS` Not for me decisions from different narrower rules report, in the last
 * `LEARNER_WINDOW_DAYS`. It is left out when:
 * - a rule already covers it (any rule on the source whose every condition the candidate implies, Noise or Signal);
 * - the same rule waits in Approvals;
 * - the owner decided the same rule before (rejected it, or accepted it and later removed it), until
 *   `LEARNER_MIN_DECISIONS` decisions newer than that support it again.
 *
 * It never names only the kind: everything of a type from a source is a scope Not for me offers the owner directly,
 * and too wide to infer. When the same decisions support several candidates, only the narrowest is kept, so one set
 * of decisions makes one Proposal, the least it takes to say them. The learner reads Not for me decisions only, never
 * Dismiss, Snooze, Done or the interaction history, and proposes Noise rules only.
 */

export const LEARNER_MIN_DECISIONS = 3;
export const LEARNER_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

/** One Not for me decision: the rule note it made (the narrower rule), when, why, and the items it closed. */
export interface LearnerDecision {
  rule: { id: string; words: string; source: RuleSource; conditions: RuleCondition[] };
  at: string;
  reason: string | null;
  /** What each item it closed reported. Empty when none is left: the rule's own conditions stand for them. */
  items: ReadonlyArray<{ facts: RuleFacts; subject: string; from: string | null }>;
}

/** A learned rule the owner decided or waits on, by its conditions. */
export interface LearnedRuleRef {
  source: RuleSource;
  conditions: readonly RuleCondition[];
}

export interface LearnerInput {
  decisions: readonly LearnerDecision[];
  /** Every rule in force. */
  rules: readonly MatchableRule[];
  /** Learned rules the owner already decided, with when. */
  decided: ReadonlyArray<LearnedRuleRef & { at: string }>;
  /** Learned rules waiting in Approvals. */
  waiting: readonly LearnedRuleRef[];
  now: Date;
}

export interface LearnedCandidate {
  source: RuleSource;
  conditions: RuleCondition[];
  /** The decisions behind it, newest first. */
  decisions: LearnerDecision[];
}

/** A condition set's key: the same rule however it was written. */
export const learnedRuleKey = (r: LearnedRuleRef): string => `${r.source}\n${conditionsText(r.source, r.conditions).toLowerCase()}`;

interface Option {
  source: RuleSource;
  condition: RuleCondition;
  rank: number;
  order: number;
}

export function learnRules(input: LearnerInput): LearnedCandidate[] {
  const recent = recentDecisions(input.decisions, input.now);
  const supported = [...options(recent).values()].flatMap((o) => {
    const behind = decisionsBehind(recent, { source: o.source, conditions: [o.condition] });
    return narrowerRules(behind).size >= LEARNER_MIN_DECISIONS ? [{ option: o, behind }] : [];
  });
  // One Proposal per set of decisions: the narrowest condition they all support.
  const bySupport = new Map<string, (typeof supported)[number]>();
  for (const s of supported) {
    const key = `${s.option.source}\n${[...narrowerRules(s.behind)].sort().join("\n")}`;
    const held = bySupport.get(key);
    if (!held || s.option.rank < held.option.rank || (s.option.rank === held.option.rank && s.option.order < held.option.order)) bySupport.set(key, s);
  }
  const waiting = new Set(input.waiting.map(learnedRuleKey));
  return [...bySupport.values()]
    .filter(({ option }) => !input.rules.some((r) => covers(r, option.source, option.condition)))
    .filter(({ option }) => !waiting.has(learnedRuleKey({ source: option.source, conditions: [option.condition] })))
    .filter(({ option, behind }) => {
      const key = learnedRuleKey({ source: option.source, conditions: [option.condition] });
      const last = input.decided.filter((d) => learnedRuleKey(d) === key).reduce<number | null>((max, d) => Math.max(max ?? 0, Date.parse(d.at)), null);
      return last === null || narrowerRules(behind.filter((d) => Date.parse(d.at) > last)).size >= LEARNER_MIN_DECISIONS;
    })
    .sort((a, b) => a.option.order - b.option.order)
    .map(({ option, behind }) => ({ source: option.source, conditions: [option.condition], decisions: [...behind].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) }));
}

/**
 * Whether a learned rule waiting in Approvals still has the support it was proposed on: `LEARNER_MIN_DECISIONS`
 * different narrower rules among the recent decisions. An Undo of Not for me removes a decision, so it can fall below.
 */
export function stillSupported(decisions: readonly LearnerDecision[], rule: LearnedRuleRef, now: Date): boolean {
  return narrowerRules(decisionsBehind(recentDecisions(decisions, now), rule)).size >= LEARNER_MIN_DECISIONS;
}

/** The decisions inside the learner's window. */
function recentDecisions(decisions: readonly LearnerDecision[], now: Date): LearnerDecision[] {
  const since = now.getTime() - LEARNER_WINDOW_DAYS * DAY_MS;
  return decisions.filter((d) => Date.parse(d.at) >= since && Date.parse(d.at) <= now.getTime());
}

/** The decisions whose items a rule matches. */
function decisionsBehind(decisions: readonly LearnerDecision[], rule: LearnedRuleRef): LearnerDecision[] {
  const matchable = [{ id: "candidate", kind: "noise" as const, source: rule.source, conditions: [...rule.conditions] }];
  return decisions.filter((d) => d.rule.source === rule.source && factsOf(d).some((facts) => matchFacts(rule.source, facts, matchable).verdict !== "none"));
}

/** The narrower rules behind decisions, by their conditions: two notes saying the same rule are one. */
const narrowerRules = (decisions: readonly LearnerDecision[]): Set<string> => new Set(decisions.map((d) => learnedRuleKey(d.rule)));

/** What a decision's items reported; a decision whose items are gone reports what its own conditions say. */
function factsOf(d: LearnerDecision): RuleFacts[] {
  if (d.items.length) return d.items.map((i) => i.facts);
  return [Object.fromEntries(d.rule.conditions.map((c) => [c.field, c.op === "has" ? true : c.op === "is_one_of" ? c.values : c.value]))];
}

/** Every condition wider than the item that a recent decision's items report, by key, in vocabulary order. */
function options(decisions: readonly LearnerDecision[]): Map<string, Option> {
  const out = new Map<string, Option>();
  for (const d of decisions) {
    const source = d.rule.source;
    RULE_FIELDS[source].forEach((field, fieldIndex) => {
      if (field.specificity === "item" || field.id === "kind") return;
      for (const facts of factsOf(d)) {
        for (const condition of conditionsFor(field.id, field.value, facts[field.id])) {
          const key = learnedRuleKey({ source, conditions: [condition] });
          if (!out.has(key)) out.set(key, { source, condition, rank: RULE_SPECIFICITY.indexOf(field.specificity), order: out.size + fieldIndex * 10_000 });
        }
      }
    });
  }
  return out;
}

/**
 * The conditions one fact offers: a flag that is set, a domain's `ends with`, a value's `is`. A field holding several
 * values names one thing several ways (a channel's id and name) except labels, which are several things; the first
 * value is the stable one a rule names.
 */
function conditionsFor(field: string, value: "text" | "domain" | "flag", fact: RuleFacts[string]): RuleCondition[] {
  if (value === "flag") return fact === true ? [{ field, op: "has" }] : [];
  if (fact === undefined || typeof fact === "boolean") return [];
  const values = (typeof fact === "string" ? [fact] : field === "label" ? [...fact] : fact.slice(0, 1)).map((v) => v.trim()).filter((v) => v && !v.includes("`"));
  return values.map((v) => (value === "domain" ? { field, op: "ends_with", value: v } : { field, op: "is", value: v }));
}

/** Whether a rule already covers a one-condition candidate: the candidate implies each of its conditions. */
function covers(rule: MatchableRule, source: RuleSource, c: RuleCondition): boolean {
  return rule.source === source && rule.conditions.length > 0 && rule.conditions.every((r) => implies(c, r));
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const inDomain = (v: string, domain: string) => {
  const d = domain.trim().toLowerCase().replace(/^\.+/, "");
  return same(v, d) || v.trim().toLowerCase().endsWith(`.${d}`);
};

/** Whether everything `c` matches, `r` matches too. */
function implies(c: RuleCondition, r: RuleCondition): boolean {
  if (c.field !== r.field) return false;
  const values = c.op === "has" ? [] : c.op === "is_one_of" ? c.values : [c.value];
  switch (r.op) {
    case "has":
      return c.op === "has";
    case "is":
      return c.op === "is" && same(c.value, r.value);
    case "is_one_of":
      return (c.op === "is" || c.op === "is_one_of") && values.every((v) => r.values.some((w) => same(v, w)));
    case "ends_with":
      return c.op !== "has" && values.every((v) => inDomain(v, r.value));
  }
}
