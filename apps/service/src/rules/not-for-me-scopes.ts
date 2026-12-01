import { isRuleSource, rowText, RULE_SOURCE_LABELS, type RuleCondition, type RuleSource } from "@attache/contracts";
import type { InboxRecord } from "../attention/inbox-record.ts";
import type { RuleFacts } from "./observation-facts.ts";

/**
 * The scopes Not for me offers on an Inbox item (spec #158), worked out from what the item's observation reported
 * (its rule facts) and nothing else, so every Machine offers the same ones and the panel needs no rules of its own.
 * Narrowest first: the item or thread, then a person, then a place, then everything of the item's type from its source.
 * A scope whose fact the source did not report is left out; a source that is not a rule source offers none.
 */
export interface NotForMeScopeOption {
  /** The vocabulary field the scope's rule names (`sender`, `repository`, `kind`). */
  id: string;
  /** The scope as the panel offers it: "This sender: mia@client.example". */
  words: string;
  /** The rule in a few words, as the decided row says it: "sender mia@client.example". */
  rule: string;
  /** The rule note's title, the rule in plain words: "Gmail: sender mia@client.example is noise". */
  title: string;
  conditions: RuleCondition[];
}

/** What each source calls the item itself, by its observation kind. */
const ITEM_WORDS: Readonly<Record<string, string>> = {
  review_request: "pull request",
  authored_pr: "pull request",
  assigned_issue: "issue",
  jira_work_item: "work item",
  confluence_mention: "page",
  confluence_page: "page",
};

/** An observation kind in words, one and many: what "everything of this type" covers. */
const KIND_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  gmail_thread: ["email thread", "email threads"],
  slack_dm: ["direct message", "direct messages"],
  slack_mention: ["mention", "mentions"],
  slack_channel_message: ["channel message", "channel messages"],
  review_request: ["review request", "review requests"],
  authored_pr: ["pull request you opened", "pull requests you opened"],
  assigned_issue: ["assigned issue", "assigned issues"],
  jira_work_item: ["work item", "work items"],
  confluence_mention: ["page mention", "page mentions"],
  confluence_page: ["page", "pages"],
};

const kindWords = (kind: string): readonly [string, string] => KIND_WORDS[kind] ?? [kind.replace(/_/g, " "), `${kind.replace(/_/g, " ")}s`];

/** A fact's values: the first is the stable one a rule names (an id), the last the one people read (a name). */
function values(fact: RuleFacts[string]): { value: string; shown: string } | null {
  if (typeof fact === "string") return fact.trim() ? { value: fact, shown: fact } : null;
  if (Array.isArray(fact) && fact.length) return { value: fact[0]!, shown: fact[fact.length - 1]! };
  return null;
}

type Shape = { kind: "self"; noun: string } | { kind: "place"; label: string; op?: "ends_with" } | { kind: "type" };

/** The scopes each source offers, narrowest first, by vocabulary field. */
const SCOPES: Readonly<Record<RuleSource, ReadonlyArray<readonly [string, Shape]>>> = {
  gmail: [["thread", { kind: "self", noun: "thread" }], ["sender", { kind: "place", label: "sender" }], ["sender_domain", { kind: "place", label: "sender domain", op: "ends_with" }], ["kind", { kind: "type" }]],
  slack: [["thread", { kind: "self", noun: "thread" }], ["person", { kind: "place", label: "person" }], ["channel", { kind: "place", label: "channel" }], ["kind", { kind: "type" }]],
  github: [["item", { kind: "self", noun: "" }], ["author", { kind: "place", label: "author" }], ["repository", { kind: "place", label: "repository" }], ["kind", { kind: "type" }]],
  jira: [["item", { kind: "self", noun: "" }], ["project", { kind: "place", label: "project" }], ["kind", { kind: "type" }]],
  confluence: [["item", { kind: "self", noun: "" }], ["space", { kind: "place", label: "space" }], ["kind", { kind: "type" }]],
  gcal: [["series", { kind: "self", noun: "series" }], ["organiser", { kind: "place", label: "organiser" }]],
};

/** "sender domain" reads as "This sender's domain" in the panel. */
const thisWords = (label: string) => (label === "sender domain" ? "This sender's domain" : `This ${label}`);

export function notForMeScopes(source: string, facts: RuleFacts | null, subject: string): NotForMeScopeOption[] {
  if (!facts || !isRuleSource(source)) return [];
  const name = RULE_SOURCE_LABELS[source];
  const kind = typeof facts.kind === "string" ? facts.kind : "";
  // A direct message's channel is the conversation with one person, which the person scope already offers.
  const dm = source === "slack" && facts.dm === true;
  return SCOPES[source].flatMap(([field, shape]): NotForMeScopeOption[] => {
    if (dm && field === "channel") return [];
    const fact = values(facts[field]);
    if (!fact) return [];
    if (shape.kind === "self") {
      const noun = shape.noun || ITEM_WORDS[kind] || "item";
      return [{ id: field, words: thisWords(noun), rule: `this ${noun}`, title: `${name}: the ${noun} “${subject}” is noise`, conditions: [{ field, op: "is", value: fact.value }] }];
    }
    if (shape.kind === "place") {
      return [{ id: field, words: `${thisWords(shape.label)}: ${fact.shown}`, rule: `${shape.label} ${fact.shown}`, title: `${name}: ${shape.label} ${fact.shown} is noise`, conditions: [{ field, op: shape.op ?? "is", value: fact.value }] }];
    }
    const [one, many] = kindWords(fact.value);
    return [{ id: field, words: `Everything of this type from ${name}: ${many}`, rule: `every ${one} from ${name}`, title: `${name}: every ${one} is noise`, conditions: [{ field, op: "is", value: fact.value }] }];
  });
}

/** The Not for me scopes an Inbox record offers, with the rule each would make; the item's subject names a thread. */
export function scopesOfRecord(rec: Pick<InboxRecord, "item">): NotForMeScopeOption[] {
  return notForMeScopes(rec.item.sourceKind, rec.item.facts, rowText(rec.item).subject);
}
