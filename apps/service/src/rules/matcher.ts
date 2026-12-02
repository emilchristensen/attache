import { RULE_SPECIFICITY, ruleField, type Rule, type RuleCondition, type RuleSource } from "@attache/contracts";
import type { Observation } from "../connectors/types.ts";
import { observationFacts, type RuleFacts } from "./observation-facts.ts";

/**
 * The rule matcher (ADR 0009): pure, run once per observation at intake. Given
 * what an observation reports and the rule set, it returns which rule decides
 * and whether that makes the observation noise or signal.
 *
 * A rule matches when every one of its conditions holds (a rule without
 * conditions never matches). Among the rules that match, the most specific
 * decides: a rule is as specific as its narrowest condition (`RULE_SPECIFICITY`).
 * When the most specific rules disagree, Signal wins the tie.
 */

export type MatchableRule = Pick<Rule, "id" | "kind" | "source" | "conditions">;

export type RuleVerdict<R extends MatchableRule = MatchableRule> = { verdict: "none" } | { verdict: "noise" | "signal"; rule: R };

export function matchObservation<R extends MatchableRule>(input: { source: RuleSource; observation: Observation }, rules: readonly R[]): RuleVerdict<R> {
  return rules.some((r) => r.source === input.source) ? matchFacts(input.source, observationFacts(input.source, input.observation), rules) : { verdict: "none" };
}

export function matchFacts<R extends MatchableRule>(source: RuleSource, facts: RuleFacts, rules: readonly R[]): RuleVerdict<R> {
  let best: { rule: R; rank: number } | null = null;
  for (const rule of rules) {
    if (rule.source !== source || !rule.conditions.length || !rule.conditions.every((c) => holds(c, facts[c.field]))) continue;
    const rank = specificity(source, rule);
    // Narrower wins; at the same rank Signal wins; otherwise the first rule listed keeps it, so the answer is stable.
    if (!best || rank < best.rank || (rank === best.rank && rule.kind === "signal" && best.rule.kind === "noise")) best = { rule, rank };
  }
  return best ? { verdict: best.rule.kind, rule: best.rule } : { verdict: "none" };
}

/** The rank of a rule's narrowest condition: 0 for an item or thread, up to the last for a category, flag or kind. */
function specificity(source: RuleSource, rule: MatchableRule): number {
  const last = RULE_SPECIFICITY.length - 1;
  return Math.min(...rule.conditions.map((c) => {
    const f = ruleField(source, c.field);
    return f ? RULE_SPECIFICITY.indexOf(f.specificity) : last;
  }));
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

function holds(c: RuleCondition, fact: RuleFacts[string]): boolean {
  if (c.op === "has") return fact === true;
  if (fact === undefined || typeof fact === "boolean") return false;
  const values = typeof fact === "string" ? [fact] : fact;
  switch (c.op) {
    case "is":
      return values.some((v) => same(v, c.value));
    case "is_one_of":
      return values.some((v) => c.values.some((w) => same(v, w)));
    case "ends_with": {
      // A domain ends with another only at a dot: `mail.shop.example` ends with `shop.example`, `evilshop.example` does not.
      const suffix = c.value.trim().toLowerCase().replace(/^\.+/, "");
      return values.some((v) => same(v, suffix) || v.trim().toLowerCase().endsWith(`.${suffix}`));
    }
  }
}
