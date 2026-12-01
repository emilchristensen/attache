import { isRuleSource, type Rule, type RuleSource } from "@attache/contracts";
import type { Observation } from "../connectors/types.ts";
import { displayName, emailAddress } from "../connectors/gmail.ts";
import type { Caught } from "./caught-list.ts";
import { matchObservation } from "./matcher.ts";
import { jiraProjectOf } from "./observation-facts.ts";

/** What intake did with one Source refresh's observations. */
export interface Screened {
  /**
   * Everything a Noise rule did not keep out, in the order the connector read it. A Signal match carries its rule's
   * id on the item the connector raised, or raises a Followed item (`signal_match`) when the connector raised none.
   */
  kept: Observation[];
  /** The item keys of the observations Noise rules kept out: the connector's item, or the Followed item it would be. */
  keptOut: string[];
  /** Every rule match, for the Audit: what Noise rules kept out and what Signal rules brought forward. */
  matched: Caught[];
}

/** How a Followed item ranks among the service's items: below what a Connection raises on its own. */
export const SIGNAL_MATCH_PRIORITY = 50;

/**
 * Intake (ADR 0009): run the rule matcher once on every observation a Source
 * refresh read, before anything is stored. A Noise match is dropped here, so it
 * never reaches the observation table, the evidence snapshot, the search index
 * or the Inbox. A Signal match is stored as usual and always has an Inbox item.
 * Both go to the caught list. Connections that are not a rule source (the data
 * folder, imported folders) pass through untouched.
 */
export function screenObservations(connection: { id: string; kind: string }, observations: readonly Observation[], rules: readonly Rule[]): Screened {
  if (!isRuleSource(connection.kind) || !rules.length) return { kept: [...observations], keptOut: [], matched: [] };
  const source = connection.kind;
  return observations.reduce<Screened>(
    (out, o) => {
      const v = matchObservation({ source, observation: o }, rules);
      if (v.verdict === "none") return { ...out, kept: [...out.kept, o] };
      const matched = [...out.matched, { connectionId: connection.id, kind: o.kind, externalId: o.externalId, ruleId: v.rule.id, source, from: fromOf(source, o), subject: o.title, url: o.url ?? null, occurredAt: o.occurredAt ?? null }];
      // An observation the connector raised nothing for may still have a Followed item from before the rule.
      if (v.verdict === "noise") return { ...out, matched, keptOut: [...out.keptOut, o.attention?.key ?? followedKey(source, o)] };
      return { ...out, matched, kept: [...out.kept, followed(source, o, v.rule)] };
    },
    { kept: [], keptOut: [], matched: [] },
  );
}

/** The item key of the Followed item a Signal rule raises for an observation the connector raised nothing for. */
const followedKey = (source: RuleSource, o: Observation): string => `signal:${source}:${o.kind}:${o.externalId}`;

/** A kept observation a Signal rule matched: its item gains the rule's id, or it raises a Followed item of its own. */
function followed(source: RuleSource, o: Observation, rule: Rule): Observation {
  if (o.attention) return { ...o, attention: { ...o.attention, signalRule: rule.id } };
  // Who or where it came from, as the row's source line names it: a sender's name, a channel, a repository.
  const from = source === "gmail" && o.author ? displayName(o.author) : fromOf(source, o);
  return {
    ...o,
    attention: {
      key: followedKey(source, o),
      kind: "signal_match",
      title: o.title,
      summary: from ? `From ${from}` : "",
      why: `Your Signal rule matched it: ${rule.words}.`,
      ...(o.url ? { url: o.url } : {}),
      priority: SIGNAL_MATCH_PRIORITY,
      signalRule: rule.id,
    },
  };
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
