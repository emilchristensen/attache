import { describe, expect, it } from "vitest";
import type { RuleCondition, RuleKind, RuleSource } from "@attache/contracts";
import type { Observation } from "../src/connectors/types.ts";
import { matchFacts, matchObservation, type MatchableRule } from "../src/rules/matcher.ts";

/** Observations shaped as each connector reports them today (see `src/connectors/*.ts`). */
const gmail: Observation = {
  kind: "gmail_thread",
  externalId: "thr-42",
  title: "Big sale this weekend",
  url: "https://mail.google.com/mail/u/0/#inbox/thr-42",
  author: "Shop News <News@Mail.Shop.example>",
  data: { unread: true },
  fingerprintParts: [],
};
const slack: Observation = {
  kind: "slack_channel_message",
  externalId: "C0001:1712.0001",
  title: "Deploy finished",
  author: "deploybot",
  data: { channel: "C0001", channelName: "bolia-releases", ts: "1712.0001", threadTs: "1712.0000", user: "U0BOT", userName: "deploybot" },
  fingerprintParts: [],
};
const slackDm: Observation = {
  kind: "slack_dm",
  externalId: "D0001:1712.0002",
  title: "Lunch?",
  author: "Bob",
  data: { channel: "D0001", ts: "1712.0002", user: "U0BOB", userName: "Bob" },
  fingerprintParts: [],
};
const github: Observation = {
  kind: "review_request",
  externalId: "acme/shop#12",
  title: "Bump deps",
  author: "dependabot[bot]",
  data: { repo: "acme/shop", number: 12, labels: ["dependencies", "chore"] },
  fingerprintParts: [],
};
const jira: Observation = { kind: "jira_work_item", externalId: "OPS-7", title: "OPS-7: Rotate keys", data: { key: "OPS-7", project: "OPS" }, fingerprintParts: [] };
const jiraWithoutProject: Observation = { kind: "jira_work_item", externalId: "WEB-3", title: "WEB-3: Fix footer", data: { key: "WEB-3", project: null }, fingerprintParts: [] };
const confluence: Observation = { kind: "confluence_page", externalId: "98765", title: "Release notes", author: "Mia Jensen", data: { contentId: "98765", space: "ENG" }, fingerprintParts: [] };
const gcal: Observation = { kind: "calendar_event", externalId: "evt1", title: "Weekly sync", author: "Organiser@Client.example", data: {}, fingerprintParts: [] };

let n = 0;
function rule(source: RuleSource, kind: RuleKind, ...conditions: RuleCondition[]): MatchableRule {
  return { id: `rule-${++n}`, source, kind, conditions };
}
const is = (field: string, value: string): RuleCondition => ({ field, op: "is", value });
const oneOf = (field: string, ...values: string[]): RuleCondition => ({ field, op: "is_one_of", values });
const endsWith = (field: string, value: string): RuleCondition => ({ field, op: "ends_with", value });

describe("the rule matcher: each source's fields and operators", () => {
  const cases: Array<[string, RuleSource, Observation, RuleCondition, boolean]> = [
    ["Gmail thread", "gmail", gmail, is("thread", "thr-42"), true],
    ["Gmail thread, another one", "gmail", gmail, is("thread", "thr-43"), false],
    ["Gmail sender is the address, whatever its case or display name", "gmail", gmail, is("sender", "news@mail.shop.example"), true],
    ["Gmail sender is one of", "gmail", gmail, oneOf("sender", "a@b.example", "news@mail.shop.example"), true],
    ["Gmail sender is one of, none of them", "gmail", gmail, oneOf("sender", "a@b.example", "c@d.example"), false],
    ["Gmail sender domain is", "gmail", gmail, is("sender_domain", "mail.shop.example"), true],
    ["Gmail sender domain ends with a parent domain", "gmail", gmail, endsWith("sender_domain", "shop.example"), true],
    ["Gmail sender domain ends with the domain itself", "gmail", gmail, endsWith("sender_domain", "mail.shop.example"), true],
    ["Gmail sender domain ends with only on a dot", "gmail", gmail, endsWith("sender_domain", "hop.example"), false],
    ["Gmail kind", "gmail", gmail, is("kind", "gmail_thread"), true],
    ["Slack thread is the channel and the thread's first message", "slack", slack, is("thread", "C0001:1712.0000"), true],
    ["Slack person by id", "slack", slack, is("person", "U0BOT"), true],
    ["Slack person by name", "slack", slack, is("person", "DeployBot"), true],
    ["Slack channel by id", "slack", slack, is("channel", "C0001"), true],
    ["Slack channel by name", "slack", slack, is("channel", "bolia-releases"), true],
    ["Slack channel by name with its #", "slack", slack, is("channel", "#bolia-releases"), true],
    ["Slack channel, another one", "slack", slack, is("channel", "#general"), false],
    ["Slack direct message's thread is its message", "slack", slackDm, is("thread", "D0001:1712.0002"), true],
    ["Slack kind", "slack", slackDm, oneOf("kind", "slack_dm", "slack_mention"), true],
    ["GitHub item", "github", github, is("item", "acme/shop#12"), true],
    ["GitHub author", "github", github, is("author", "dependabot[bot]"), true],
    ["GitHub repository", "github", github, is("repository", "acme/shop"), true],
    ["GitHub label: any of the item's labels", "github", github, is("label", "chore"), true],
    ["GitHub label is one of", "github", github, oneOf("label", "bug", "dependencies"), true],
    ["GitHub label it does not carry", "github", github, is("label", "bug"), false],
    ["GitHub kind", "github", github, is("kind", "review_request"), true],
    ["Jira item", "jira", jira, is("item", "OPS-7"), true],
    ["Jira project", "jira", jira, is("project", "ops"), true],
    ["Jira project from the key when the view has none", "jira", jiraWithoutProject, is("project", "WEB"), true],
    ["Jira kind", "jira", jira, is("kind", "jira_work_item"), true],
    ["Confluence item", "confluence", confluence, is("item", "98765"), true],
    ["Confluence space", "confluence", confluence, is("space", "ENG"), true],
    ["Confluence author", "confluence", confluence, is("author", "mia jensen"), true],
    ["Confluence kind", "confluence", confluence, is("kind", "confluence_mention"), false],
    ["Google Calendar organiser", "gcal", gcal, is("organiser", "organiser@client.example"), true],
    ["Google Calendar kind", "gcal", gcal, is("kind", "calendar_event"), true],
    ["a field the source does not report", "gmail", gmail, is("channel", "C0001"), false],
  ];
  it.each(cases)("%s", (_name, source, observation, condition, matches) => {
    const r = rule(source, "noise", condition);
    expect(matchObservation({ source, observation }, [r])).toEqual(matches ? { verdict: "noise", rule: r } : { verdict: "none" });
  });

  it("a flag condition holds when the observation's flag is set", () => {
    const r = rule("slack", "noise", { field: "flag", op: "has" });
    expect(matchFacts("slack", { flag: true }, [r])).toEqual({ verdict: "noise", rule: r });
    expect(matchFacts("slack", { flag: false }, [r])).toEqual({ verdict: "none" });
    expect(matchFacts("slack", {}, [r])).toEqual({ verdict: "none" });
  });

  it("a rule applies only to observations of its own source", () => {
    expect(matchObservation({ source: "slack", observation: gmail }, [rule("gmail", "noise", is("kind", "gmail_thread"))])).toEqual({ verdict: "none" });
  });
});

describe("the rule matcher: every condition must hold", () => {
  it("matches when all conditions hold, and not when one fails", () => {
    const all = rule("gmail", "noise", endsWith("sender_domain", "shop.example"), is("kind", "gmail_thread"));
    const oneFails = rule("gmail", "noise", endsWith("sender_domain", "shop.example"), is("thread", "thr-1"));
    expect(matchObservation({ source: "gmail", observation: gmail }, [all])).toEqual({ verdict: "noise", rule: all });
    expect(matchObservation({ source: "gmail", observation: gmail }, [oneFails])).toEqual({ verdict: "none" });
  });

  it("a rule with no conditions never matches", () => {
    expect(matchObservation({ source: "gmail", observation: gmail }, [rule("gmail", "noise")])).toEqual({ verdict: "none" });
  });

  it("no rules, no verdict", () => {
    expect(matchObservation({ source: "gmail", observation: gmail }, [])).toEqual({ verdict: "none" });
  });
});

describe("the rule matcher: the most specific rule decides, Signal winning a tie", () => {
  const thread = is("thread", "thr-42");
  const sender = is("sender", "news@mail.shop.example");
  const domain = endsWith("sender_domain", "shop.example");
  const kind = is("kind", "gmail_thread");
  const cases: Array<[string, Array<[RuleKind, RuleCondition[]]>, RuleKind]> = [
    ["thread beats sender", [["noise", [sender]], ["signal", [thread]]], "signal"],
    ["sender beats place (domain)", [["signal", [domain]], ["noise", [sender]]], "noise"],
    ["place beats kind", [["noise", [kind]], ["signal", [domain]]], "signal"],
    ["thread beats kind", [["signal", [kind]], ["noise", [thread]]], "noise"],
    ["a rule is as specific as its narrowest condition", [["signal", [sender]], ["noise", [kind, thread]]], "noise"],
    ["Signal wins a tie on the thread", [["noise", [thread]], ["signal", [thread]]], "signal"],
    ["Signal wins a tie on kind", [["signal", [kind]], ["noise", [kind]]], "signal"],
  ];
  it.each(cases)("%s", (_name, rules, verdict) => {
    const made = rules.map(([k, conds]) => rule("gmail", k, ...conds));
    // Each case has one rule of the winning kind.
    const winner = made.find((r) => r.kind === verdict);
    expect(matchObservation({ source: "gmail", observation: gmail }, made)).toEqual({ verdict, rule: winner });
  });

  it("a rule that does not match never decides, however specific", () => {
    const narrow = rule("gmail", "signal", is("thread", "thr-1"));
    const wide = rule("gmail", "noise", kind);
    expect(matchObservation({ source: "gmail", observation: gmail }, [narrow, wide])).toEqual({ verdict: "noise", rule: wide });
  });

  it("GitHub: author is a person, repository a place, label a category", () => {
    const byLabel = rule("github", "signal", is("label", "chore"));
    const byRepo = rule("github", "noise", is("repository", "acme/shop"));
    const byAuthor = rule("github", "signal", is("author", "dependabot[bot]"));
    expect(matchObservation({ source: "github", observation: github }, [byLabel, byRepo])).toEqual({ verdict: "noise", rule: byRepo });
    expect(matchObservation({ source: "github", observation: github }, [byRepo, byAuthor])).toEqual({ verdict: "signal", rule: byAuthor });
  });

  it("Slack: the channel is a place, the person narrower", () => {
    const channel = rule("slack", "noise", is("channel", "#bolia-releases"));
    const person = rule("slack", "signal", is("person", "U0BOT"));
    expect(matchObservation({ source: "slack", observation: slack }, [channel, person])).toEqual({ verdict: "signal", rule: person });
  });
});
