import type { AttentionItemView } from "./attention.ts";

/**
 * What an Inbox row's middle and trailing columns say. The subject is the item's own words; where a connector's
 * title starts with what the kind word already says ("Review acme/web#42: ...", "Reply to Nora: ..."), the row moves
 * the repository, sender or key to the source line and keeps the rest as the subject. A title is kept whole when
 * nothing would be left, so stripping never loses what tells two items apart.
 */

const SOURCE_NAME: Readonly<Record<string, string>> = {
  vault: "Notes",
  github: "GitHub",
  jira: "Jira",
  confluence: "Confluence",
  slack: "Slack",
  gmail: "Gmail",
  gcal: "Google Calendar",
  replication: "Replication",
  replication_merge: "Replication",
};

/** Fact reviews come from the Brain's curated notes, whichever Connection read them. */
const KIND_SOURCE: Readonly<Record<string, string>> = { "fact-review": "Brain" };

type RowItem = Pick<AttentionItemView, "kind" | "sourceKind" | "title" | "summary" | "url">;

export interface RowText {
  subject: string;
  /** The source, then the sender, repository, key or note when the item names one: "GitHub · acme/web #42". */
  source: string;
}

interface Split {
  subject: string;
  context: string | null;
}

/** A title prefix and how it splits; a match whose subject is empty or a placeholder leaves the title whole. */
type Rule = (item: RowItem) => Split | null;

const GITHUB_PATH = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)/;

function githubPlace(url: string | null): string | null {
  const m = url ? GITHUB_PATH.exec(url) : null;
  return m ? `${m[1]} #${m[2]}` : null;
}

function after(re: RegExp, title: string): RegExpExecArray | null {
  const m = re.exec(title);
  return m && m.at(-1)?.trim() ? m : null;
}

const RULES: Readonly<Record<string, Rule>> = {
  review_request: (i) => ({ subject: after(/^Review \S+#\d+: (.*)$/s, i.title)?.[1] ?? i.title, context: githubPlace(i.url) }),
  authored_pr: (i) => ({ subject: i.title, context: githubPlace(i.url) }),
  assigned_issue: (i) => ({ subject: i.title, context: githubPlace(i.url) }),
  pending_reply: (i) => {
    if (i.sourceKind === "slack") return slackSplit(i, /^Reply to (.+) in Slack$/s);
    if (i.sourceKind !== "gmail") return null;
    const m = after(/^Reply to (.+?): (.*)$/s, i.title);
    return m && m[2] !== "(no subject)" ? { subject: m[2]!, context: m[1]! } : null;
  },
  mention: (i) => {
    if (i.sourceKind === "slack") return slackSplit(i, /^Mentioned in (#\S+)$/s);
    if (i.sourceKind !== "confluence") return null;
    const m = after(/^Mentioned in "(.*)"$/s, i.title);
    return m ? { subject: m[1]!, context: /^(.+?) mentioned you/.exec(i.summary)?.[1] ?? null } : null;
  },
  overdue_work_item: jiraSplit,
  due_work_item: jiraSplit,
  deadline: (i) => {
    const m = after(/^(?:Overdue|Due today|Due in \d+ days?): (.*)$/s, i.title);
    return m ? { subject: m[1]!, context: /^From “(.+?)” \(/.exec(i.summary)?.[1] ?? null } : null;
  },
  invite_response: (i) => {
    const m = after(/^Respond to invite: (.*)$/s, i.title);
    return m ? { subject: m[1]!, context: null } : null;
  },
  // A Followed item's summary names who or where it came from ("From Google Calendar", "From #bolia-releases").
  signal_match: (i) => ({ subject: i.title, context: after(/^From (.+)$/s, i.summary)?.[1]?.trim() ?? null }),
  meeting_prep: (i) => {
    const m = after(/^Prepare for (.*)$/s, i.title);
    return m ? { subject: m[1]!, context: null } : null;
  },
};

/**
 * Slack's message markup as words: `<@U1|Alex>` "@Alex", `<@U1>` "@someone", `<#C1|ops>` "#ops", `<!here>` "@here",
 * `<!subteam^S1|@team>` "@team" and `<!date^…|2014-02-18>` "2014-02-18" (their fallback text), `<url|label>` "label",
 * then its three escapes (`&amp;`, `&lt;`, `&gt;`) decoded.
 */
function slackText(text: string): string {
  return (text.split("\n")[0] ?? "")
    .replace(/<@[A-Z0-9]+\|([^>]+)>/g, "@$1")
    .replace(/<@[A-Z0-9]+>/g, "@someone")
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, "#$1")
    .replace(/<!(here|channel|everyone)>/g, "@$1")
    .replace(/<[^|>]+\|([^>]+)>/g, "$1")
    .replace(/<([^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

/** A Slack title only names the sender or channel, so the message is the subject and that name moves to the source line. */
function slackSplit(i: RowItem, named: RegExp): Split {
  return { subject: slackText(i.summary) || i.title, context: named.exec(i.title)?.[1] ?? null };
}

function jiraSplit(i: RowItem): Split | null {
  const m = after(/^([A-Z][A-Z0-9]*-\d+) [^:]*: (.*)$/s, i.title);
  return m ? { subject: m[2]!, context: m[1]! } : null;
}

/** "new_source" reads "New source". */
function readable(word: string): string {
  const words = word.replace(/[_-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Unknown source";
}

/** A table's own entry, so a kind such as "constructor" never finds an inherited property. */
const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

export function rowText(item: RowItem): RowText {
  const split = own(RULES, item.kind)?.(item) ?? { subject: item.title, context: null };
  const source = own(KIND_SOURCE, item.kind) ?? own(SOURCE_NAME, item.sourceKind) ?? readable(item.sourceKind);
  return { subject: split.subject, source: split.context ? `${source} · ${split.context}` : source };
}

/** Who or where the item names beside its source, such as the sender of a reply ("Nora Lind"); null when none. */
export function rowContext(item: RowItem): string | null {
  return own(RULES, item.kind)?.(item)?.context ?? null;
}

