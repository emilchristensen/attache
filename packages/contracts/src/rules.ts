import { z } from "zod";

/**
 * Noise and Signal rules (ADR 0009): the shared condition vocabulary.
 *
 * A rule names one source and a list of conditions on what that source reports;
 * it matches an observation when every condition holds. The fields per source
 * are fixed here, so a rule note, the rule matcher, the Not for me scopes and a
 * typed rule all speak the same words. A field a later release adds is a new
 * entry; never rename an id, since rule notes in the Brain name fields by their
 * label and the matcher by their id.
 */

/** The sources rules apply to: those whose Source refresh brings observations from outside. */
export const RULE_SOURCES = ["gmail", "slack", "github", "jira", "confluence", "gcal"] as const;
export type RuleSource = (typeof RULE_SOURCES)[number];

/** Each source's name as a rule note writes it. */
export const RULE_SOURCE_LABELS: Readonly<Record<RuleSource, string>> = Object.freeze({
  gmail: "Gmail",
  slack: "Slack",
  github: "GitHub",
  jira: "Jira",
  confluence: "Confluence",
  gcal: "Google Calendar",
});

export const isRuleSource = (s: string): s is RuleSource => (RULE_SOURCES as readonly string[]).includes(s);

/** Noise keeps matching things out of Attache; Signal brings them forward. */
export type RuleKind = "noise" | "signal";

/** `ends_with` is for domains only; `has` for flags only, and takes no value. */
export type RuleOperator = "is" | "is_one_of" | "ends_with" | "has";

/** How an operator reads in a rule note. */
export const RULE_OPERATOR_WORDS: Readonly<Record<RuleOperator, string>> = Object.freeze({ is: "is", is_one_of: "is one of", ends_with: "ends with", has: "has" });

export type RuleCondition =
  | { field: string; op: "is"; value: string }
  | { field: string; op: "is_one_of"; values: string[] }
  | { field: string; op: "ends_with"; value: string }
  | { field: string; op: "has" };

/**
 * How narrow a condition is, narrowest first: the item or thread itself, a
 * person or sender, a place (channel, repository, project, space, domain,
 * series, organiser), then a category, flag or kind. A rule is as specific as
 * its narrowest condition; when rules disagree the most specific one decides.
 */
export const RULE_SPECIFICITY = ["item", "person", "place", "category"] as const;
export type RuleSpecificity = (typeof RULE_SPECIFICITY)[number];

/** `text`: `is` and `is one of`; `domain`: those and `ends with`; `flag`: `has`. */
export type RuleFieldValue = "text" | "domain" | "flag";

export interface RuleField {
  id: string;
  /** How the field reads in a rule note, e.g. "sender domain". Unique within its source. */
  label: string;
  specificity: RuleSpecificity;
  value: RuleFieldValue;
}

const field = (id: string, label: string, specificity: RuleSpecificity, value: RuleFieldValue = "text"): RuleField => Object.freeze({ id, label, specificity, value });

/** The observation's kind, as its connector names it (`gmail_thread`, `slack_dm`, `review_request`). Every source has it. */
const KIND = field("kind", "kind", "category");

/** Whether a bot or app wrote it: Slack and GitHub both name it so. */
const BOT = field("bot", "bot author", "category", "flag");

/** The fields each source reports today. */
export const RULE_FIELDS: Readonly<Record<RuleSource, readonly RuleField[]>> = Object.freeze({
  gmail: Object.freeze([
    field("thread", "thread", "item"),
    field("sender", "sender", "person"),
    field("sender_domain", "sender domain", "place", "domain"),
    // Gmail's inbox tab: Primary, Promotions, Updates, Social or Forums.
    field("category", "category", "category"),
    KIND,
  ]),
  slack: Object.freeze([field("thread", "thread", "item"), field("person", "person", "person"), field("channel", "channel", "place"), BOT, field("dm", "direct message flag", "category", "flag"), KIND]),
  github: Object.freeze([field("item", "item", "item"), field("author", "author", "person"), field("repository", "repository", "place"), field("label", "label", "category"), BOT, KIND]),
  jira: Object.freeze([
    field("item", "item", "item"),
    field("reporter", "reporter", "person"),
    field("project", "project", "place"),
    field("issue_type", "issue type", "category"),
    field("label", "label", "category"),
    KIND,
  ]),
  confluence: Object.freeze([field("item", "item", "item"), field("space", "space", "place"), field("author", "author", "person"), KIND]),
  // A recurring meeting's series is a place, like its organiser.
  gcal: Object.freeze([field("series", "series", "place"), field("organiser", "organiser", "place"), KIND]),
});

/** A source's field by id; null when the source has no such field. */
export function ruleField(source: RuleSource, id: string): RuleField | null {
  return RULE_FIELDS[source].find((f) => f.id === id) ?? null;
}

/** A source's vocabulary as people write it: the fields that take a value, and the flags, written "has" and their label. */
export function ruleFieldsAndFlags(source: RuleSource): { fields: readonly RuleField[]; flags: readonly RuleField[] } {
  return { fields: RULE_FIELDS[source].filter((f) => f.value !== "flag"), flags: RULE_FIELDS[source].filter((f) => f.value === "flag") };
}

/** Why a rule cannot be typed in words here: no model is connected. `POST /rules/draft` and the Audit say it. */
export const RULE_NEEDS_MODEL_WORDS = "Typing a rule needs a model. Connect one in Connections.";

/**
 * Why no rule can be made now: a Machine heard from in the last 30 days runs a release that cannot read rules
 * (ADR 0008). Every route that writes a rule, and the Audit, say it.
 */
export const RULE_BRAIN_FORMAT_WORDS = "A rule must be readable on every Machine. Update Attache on your other Machines, then try again.";

/** Whether an operator may be used on a field. */
export function operatorFits(op: RuleOperator, value: RuleFieldValue): boolean {
  if (value === "flag") return op === "has";
  if (op === "has") return false;
  return op !== "ends_with" || value === "domain";
}

/** How a rule came to be: Not for me, typed in the Audit, learned and accepted, or written by hand in the Brain. */
export type RuleOriginKind = "not_for_me" | "typed" | "learned" | "by_hand";

export const RULE_ORIGIN_WORDS: Readonly<Record<RuleOriginKind, string>> = Object.freeze({
  not_for_me: "Not for me",
  typed: "Typed",
  learned: "Learned and accepted",
  by_hand: "By hand",
});

/** A rule as read from its note in the Rules area. */
export interface Rule {
  /** The note's `id`. */
  id: string;
  /** The note's path in the Brain, e.g. `memory/rules/gmail-shop-news-is-noise.md`. */
  relPath: string;
  /** The rule in plain words: the note's title. */
  words: string;
  kind: RuleKind;
  source: RuleSource;
  conditions: RuleCondition[];
  origin: { kind: RuleOriginKind; date: string | null };
  reason: string | null;
}

/** Why a rule note is not applied (`unparseable`), or a place a Signal rule names that no Connection reads (`unread_place`). */
export interface RuleWarning {
  code: "unparseable" | "unread_place";
  message: string;
}

/** One thing a rule matched (a Noise rule kept it out, a Signal rule brought it forward), as the caught list on the Machine that read it holds it. */
export interface CaughtEntry {
  ruleId: string;
  source: RuleSource;
  /** The sender, channel, repository, project, space or organiser it came from; null when the source names none. */
  from: string | null;
  subject: string;
  /** Open in the source. */
  url: string | null;
  /** When it happened at the source, or when it was caught when the source gives no time. */
  at: string;
  /** When a Source refresh last matched it. */
  caughtAt: string;
}

/** A rule note in the Audit: a rule that applies, or a note that does not parse, with its warnings. */
export interface RuleAuditEntry {
  /** The note's `id`; null for a note without one. */
  id: string | null;
  relPath: string;
  words: string;
  /** Null for a note that does not parse: it is not applied. */
  rule: Rule | null;
  /** How many things it matched on this Machine in the last `keptDays`: a Noise rule kept them out, a Signal rule brought them forward. */
  matches: number;
  caught: CaughtEntry[];
  warnings: RuleWarning[];
}

/** `GET /audit/rules`. */
export interface RulesAuditView {
  rules: RuleAuditEntry[];
  /** The Machine whose caught list holds the matches: the Reader, which reads the Connections. */
  caughtOn: { thisMachine: boolean; machine: { id: string; name: string } | null };
  /** How long the caught list keeps an entry. */
  keptDays: number;
}

/**
 * `PUT /rules/:id`: new words (the note's title), new conditions in the one-line
 * form a rule note writes (`sender is \`news@shop.example\``), or both.
 */
export const RuleEditInput = z
  .object({
    words: z.string().trim().min(1).max(300).optional(),
    conditions: z.string().trim().min(1).max(2000).optional(),
  })
  .refine((x) => x.words !== undefined || x.conditions !== undefined, { message: "Give the rule new words, new conditions or both." });
export type RuleEditInput = z.infer<typeof RuleEditInput>;

/** `PUT /rules/:id`: the rule as the Audit lists it after the change. */
export interface RuleEditAnswer {
  rule: RuleAuditEntry;
}

/** The longest rule words, the note's title, in characters. */
export const RULE_WORDS_MAX = 300;
/** The longest conditions line a rule takes, in characters. */
export const RULE_CONDITIONS_MAX = 2000;

const ruleWords = z.string().trim().min(1, "Say the rule in a few words.").max(RULE_WORDS_MAX);
const ruleKind = z.enum(["noise", "signal"]);

/**
 * `POST /rules/draft`: the owner's words and whether the rule keeps things out (noise) or brings them forward
 * (signal). `source` fixes the source, as Not for me does for its item's; without it the model names one.
 */
export const RuleDraftInput = z.object({ words: ruleWords, kind: ruleKind, source: z.enum(RULE_SOURCES).optional() });
export type RuleDraftInput = z.infer<typeof RuleDraftInput>;

/** How many examples a rule's preview shows at most. */
export const RULE_PREVIEW_EXAMPLES = 5;

/** One stored observation a drafted rule would have matched. */
export interface RulePreviewExample {
  source: RuleSource;
  /** The sender, channel, repository, project, space or organiser it came from; null when the source names none. */
  from: string | null;
  subject: string;
  url: string | null;
  at: string;
}

/** What a rule would have matched: the observations this Machine stored in the last `days`, with a few of them. */
export interface RulePreview {
  matches: number;
  days: number;
  /** Newest first, at most `RULE_PREVIEW_EXAMPLES`. */
  examples: RulePreviewExample[];
}

/** `POST /rules/draft`: the rule the model read in the owner's words, checked against the vocabulary, with its preview. */
export interface RuleDraft {
  words: string;
  kind: RuleKind;
  source: RuleSource;
  conditions: RuleCondition[];
  /** The conditions as a rule note writes them, what `POST /rules` takes back. */
  conditionsText: string;
  /** The rule in plain words: "Gmail: category is Promotions". */
  plainWords: string;
  preview: RulePreview;
  /** For a Signal rule, each place it names that no Connection reads. */
  warnings: RuleWarning[];
}

/** `POST /rules`: a confirmed draft, saved as a rule note with origin typed. */
export const RuleSaveInput = z.object({
  words: ruleWords,
  kind: ruleKind,
  source: z.enum(RULE_SOURCES),
  conditions: z.string().trim().min(1).max(RULE_CONDITIONS_MAX),
  reason: z.string().trim().max(500).optional(),
});
export type RuleSaveInput = z.infer<typeof RuleSaveInput>;

/** `POST /rules`: the new rule as the Audit lists it. */
export interface RuleSaveAnswer {
  rule: RuleAuditEntry;
}

/** `GET /rules/typing`: whether a rule can be typed in words here now: it needs a model, and the Brain format must let this Machine write rules. */
export interface RuleTyping {
  model: boolean;
  writable: boolean;
}

/** One Not for me decision a learned rule rests on, as the Proposal and the rule note list it: no bodies. */
export const LearnedRuleDecision = z.object({
  source: z.enum(RULE_SOURCES),
  /** The sender, channel, repository, project, space or organiser of the item it closed; null when the source names none. */
  from: z.string().nullable(),
  subject: z.string(),
  /** When the owner decided. */
  at: z.string(),
  /** The narrower rule the decision made, in its words. */
  rule: z.string(),
}).loose();
export type LearnedRuleDecision = z.infer<typeof LearnedRuleDecision>;

/** A wider Noise rule the rule learner proposes from Not for me decisions, as its Proposal carries it. */
export const LearnedRule = z.object({
  source: z.enum(RULE_SOURCES),
  /** The conditions as a rule note writes them. */
  conditionsText: z.string().min(1),
  /** The rule in plain words: "Gmail: category is Promotions". */
  plainWords: z.string(),
  /** Newest first. */
  decisions: z.array(LearnedRuleDecision),
  /** What it would have kept out of what the proposing Machine read, as a typed rule's draft shows it. */
  preview: z.object({
    matches: z.number(),
    days: z.number(),
    examples: z.array(z.object({ source: z.enum(RULE_SOURCES), from: z.string().nullable(), subject: z.string(), url: z.string().nullable(), at: z.string() })),
  }),
}).loose();
export type LearnedRule = z.infer<typeof LearnedRule>;
