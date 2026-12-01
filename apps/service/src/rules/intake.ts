import { isRuleSource, type Rule, type RuleSource } from "@attache/contracts";
import type { Observation } from "../connectors/types.ts";
import { emailAddress } from "../connectors/gmail.ts";
import type { Caught } from "./caught-list.ts";
import { matchObservation } from "./matcher.ts";
import { jiraProjectOf } from "./observation-facts.ts";

/** What intake did with one Source refresh's observations. */
export interface Screened {
  /** Everything a Noise rule did not keep out, in the order the connector read it. */
  kept: Observation[];
  /** What Noise rules kept out, for the caught list. */
  caught: Caught[];
  /** Kept observations a Signal rule matched. Not acted on yet; spec #158's Signal ticket raises Inbox items from them. */
  signalled: Array<{ observation: Observation; rule: Rule }>;
}

/**
 * Intake (ADR 0009): run the rule matcher once on every observation a Source
 * refresh read, before anything is stored. A Noise match is dropped here, so it
 * never reaches the observation table, the evidence snapshot, the search index
 * or the Inbox, and goes to the caught list instead. Connections that are not a
 * rule source (the data folder, imported folders) pass through untouched.
 */
export function screenObservations(connection: { id: string; kind: string }, observations: readonly Observation[], rules: readonly Rule[]): Screened {
  const out: Screened = { kept: [], caught: [], signalled: [] };
  if (!isRuleSource(connection.kind) || !rules.length) return { ...out, kept: [...observations] };
  const source = connection.kind;
  for (const o of observations) {
    const v = matchObservation({ source, observation: o }, rules);
    if (v.verdict === "noise") {
      out.caught.push({ connectionId: connection.id, kind: o.kind, externalId: o.externalId, ruleId: v.rule.id, source, from: fromOf(source, o), subject: o.title, url: o.url ?? null, occurredAt: o.occurredAt ?? null });
      continue;
    }
    out.kept.push(o);
    if (v.verdict === "signal") out.signalled.push({ observation: o, rule: v.rule });
  }
  return out;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Who or where a caught observation came from, as the Audit lists it: the sender, channel, repository, project, space or organiser. */
export function fromOf(source: RuleSource, o: Observation): string | null {
  const d = o.data;
  switch (source) {
    case "gmail":
      return o.author ? emailAddress(o.author) : null;
    case "slack": {
      const name = text(d.channelName);
      return name ? `#${name}` : (text(d.userName) ?? o.author ?? text(d.channel));
    }
    case "github":
      return text(d.repo);
    case "jira":
      return jiraProjectOf(o) ?? null;
    case "confluence":
      return text(d.space);
    case "gcal":
      return o.author ?? null;
  }
}
