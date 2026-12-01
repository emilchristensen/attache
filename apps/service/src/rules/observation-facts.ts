import type { RuleSource } from "@attache/contracts";
import type { Observation } from "../connectors/types.ts";
import { emailAddress } from "../connectors/gmail.ts";

/**
 * What one observation reports, by the vocabulary's field ids (`RULE_FIELDS`).
 * A field may hold several values (a Slack channel's id and name, a pull
 * request's labels); a condition on it holds when any of them does. A flag is a
 * boolean. A field the observation does not report is left out.
 */
export type RuleFacts = Readonly<Record<string, string | readonly string[] | boolean | undefined>>;

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const texts = (...vs: unknown[]): string[] => vs.map(text).filter((v): v is string => v !== undefined);
const flag = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const list = (v: unknown): string[] | undefined => (Array.isArray(v) ? texts(...v) : undefined);

/** The facts each source's connector puts in an observation today (see `connectors/<source>.ts`). */
export function observationFacts(source: RuleSource, o: Observation): RuleFacts {
  const d = o.data;
  const common = { kind: o.kind };
  switch (source) {
    case "gmail": {
      const sender = o.author ? emailAddress(o.author) : undefined;
      return { ...common, thread: o.externalId, sender, sender_domain: sender?.includes("@") ? sender.slice(sender.lastIndexOf("@") + 1) : undefined, category: text(d.category) };
    }
    case "slack": {
      const channel = text(d.channel);
      // A thread is its channel and its first message's time; a direct message has no thread of its own, so it is its message.
      const threadTs = text(d.threadTs) ?? text(d.ts);
      const name = text(d.channelName);
      return { ...common, thread: channel && threadTs ? `${channel}:${threadTs}` : o.externalId, person: texts(d.user, d.userName, o.author), channel: texts(channel, name, name ? `#${name}` : undefined), bot: flag(d.bot), dm: flag(d.dm) };
    }
    case "github":
      return { ...common, item: o.externalId, author: o.author, repository: text(d.repo), label: list(d.labels), bot: flag(d.authorIsBot) };
    case "jira":
      return { ...common, item: o.externalId, project: jiraProjectOf(o), issue_type: text(d.issueType), label: list(d.labels), reporter: texts(d.reporter, d.reporterId) };
    case "confluence":
      return { ...common, item: o.externalId, space: text(d.space), author: o.author };
    case "gcal":
      return { ...common, organiser: o.author, series: text(d.seriesId) };
  }
}

/** What an Inbox item keeps of its observation's facts, as plain data: the facts the source reported, and only those. */
export function keptFacts(source: RuleSource, o: Observation): Record<string, string | string[] | boolean> {
  return Object.fromEntries(Object.entries(observationFacts(source, o)).flatMap(([k, v]) => (v === undefined ? [] : [[k, typeof v === "object" ? [...v] : v]])));
}

/** A Jira issue's project, or its key's prefix when the view leaves the project out. */
export function jiraProjectOf(o: Observation): string | undefined {
  return text(o.data.project) ?? /^([A-Z][A-Z0-9_]*)-\d+$/.exec(o.externalId)?.[1];
}
