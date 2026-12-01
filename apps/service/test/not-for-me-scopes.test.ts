import { describe, expect, it } from "vitest";
import { conditionsText, type RuleSource } from "@attache/contracts";
import type { Observation } from "../src/connectors/types.ts";
import { observationFacts } from "../src/rules/observation-facts.ts";
import { matchFacts } from "../src/rules/matcher.ts";
import { notForMeScopes } from "../src/rules/not-for-me-scopes.ts";

/** Observations shaped as each connector reports them today (see `src/connectors/*.ts`). */
const OBSERVATIONS: Record<RuleSource, Observation> = {
  gmail: { kind: "gmail_thread", externalId: "thr-42", title: "Big sale", author: "Shop News <News@Mail.Shop.example>", data: { category: "Promotions" }, fingerprintParts: [] },
  slack: { kind: "slack_mention", externalId: "C0001:1712.0001", title: "ping", author: "mia", data: { channel: "C0001", channelName: "bolia-releases", ts: "1712.0001", threadTs: "1712.0000", user: "U0MIA", userName: "mia", dm: false, bot: false }, fingerprintParts: [] },
  github: { kind: "review_request", externalId: "acme/shop#3", title: "Bump lodash", author: "dependabot[bot]", data: { repo: "acme/shop", labels: [], authorIsBot: true }, fingerprintParts: [] },
  jira: { kind: "jira_work_item", externalId: "ABC-12", title: "ABC-12: Fix login", data: { project: "ABC" }, fingerprintParts: [] },
  confluence: { kind: "confluence_mention", externalId: "98765", title: "Release notes", author: "Nora", data: { space: "ENG" }, fingerprintParts: [] },
  gcal: { kind: "calendar_event", externalId: "evt_1", title: "Weekly sync", author: "bob@client.example", data: { seriesId: "series_9" }, fingerprintParts: [] },
};

const scopesOf = (source: RuleSource, subject = "Subject") => notForMeScopes(source, observationFacts(source, OBSERVATIONS[source]), subject);

describe("Not for me scopes", () => {
  it.each([
    ["gmail", [
      ["thread", "This thread", "this thread", "thread is `thr-42`", "Gmail: the thread “Subject” is noise"],
      ["sender", "This sender: news@mail.shop.example", "sender news@mail.shop.example", "sender is `news@mail.shop.example`", "Gmail: sender news@mail.shop.example is noise"],
      ["sender_domain", "This sender's domain: mail.shop.example", "sender domain mail.shop.example", "sender domain ends with `mail.shop.example`", "Gmail: sender domain mail.shop.example is noise"],
      ["kind", "Everything of this type from Gmail: email threads", "every email thread from Gmail", "kind is `gmail_thread`", "Gmail: every email thread is noise"],
    ]],
    ["slack", [
      ["thread", "This thread", "this thread", "thread is `C0001:1712.0000`", "Slack: the thread “Subject” is noise"],
      ["person", "This person: mia", "person mia", "person is `U0MIA`", "Slack: person mia is noise"],
      ["channel", "This channel: #bolia-releases", "channel #bolia-releases", "channel is `C0001`", "Slack: channel #bolia-releases is noise"],
      ["kind", "Everything of this type from Slack: mentions", "every mention from Slack", "kind is `slack_mention`", "Slack: every mention is noise"],
    ]],
    ["github", [
      ["item", "This pull request", "this pull request", "item is `acme/shop#3`", "GitHub: the pull request “Subject” is noise"],
      ["author", "This author: dependabot[bot]", "author dependabot[bot]", "author is `dependabot[bot]`", "GitHub: author dependabot[bot] is noise"],
      ["repository", "This repository: acme/shop", "repository acme/shop", "repository is `acme/shop`", "GitHub: repository acme/shop is noise"],
      ["kind", "Everything of this type from GitHub: review requests", "every review request from GitHub", "kind is `review_request`", "GitHub: every review request is noise"],
    ]],
    ["jira", [
      ["item", "This work item", "this work item", "item is `ABC-12`", "Jira: the work item “Subject” is noise"],
      ["project", "This project: ABC", "project ABC", "project is `ABC`", "Jira: project ABC is noise"],
      ["kind", "Everything of this type from Jira: work items", "every work item from Jira", "kind is `jira_work_item`", "Jira: every work item is noise"],
    ]],
    ["confluence", [
      ["item", "This page", "this page", "item is `98765`", "Confluence: the page “Subject” is noise"],
      ["space", "This space: ENG", "space ENG", "space is `ENG`", "Confluence: space ENG is noise"],
      ["kind", "Everything of this type from Confluence: page mentions", "every page mention from Confluence", "kind is `confluence_mention`", "Confluence: every page mention is noise"],
    ]],
    ["gcal", [
      ["series", "This series", "this series", "series is `series_9`", "Google Calendar: the series “Subject” is noise"],
      ["organiser", "This organiser: bob@client.example", "organiser bob@client.example", "organiser is `bob@client.example`", "Google Calendar: organiser bob@client.example is noise"],
    ]],
  ] as const)("%s offers its scopes, narrowest first", (source, expected) => {
    const scopes = scopesOf(source);
    expect(scopes.map((s) => [s.id, s.words, s.rule, conditionsText(source, s.conditions), s.title])).toEqual(expected);
  });

  it.each(Object.keys(OBSERVATIONS) as RuleSource[])("every %s scope's rule matches the item it came from", (source) => {
    const facts = observationFacts(source, OBSERVATIONS[source]);
    for (const s of scopesOf(source)) expect(matchFacts(source, facts, [{ id: s.id, kind: "noise", source, conditions: s.conditions }]).verdict, s.id).toBe("noise");
  });

  it("names a GitHub issue as an issue, and a pull request you opened as one", () => {
    const issue = notForMeScopes("github", observationFacts("github", { ...OBSERVATIONS.github, kind: "assigned_issue" }), "S");
    expect(issue.map((s) => s.words)).toEqual(["This issue", "This author: dependabot[bot]", "This repository: acme/shop", "Everything of this type from GitHub: assigned issues"]);
    const mine = notForMeScopes("github", observationFacts("github", { ...OBSERVATIONS.github, kind: "authored_pr" }), "S");
    expect(mine[0]!.words).toBe("This pull request");
  });

  it("offers no channel for a Slack direct message, and no series for a one-off meeting", () => {
    const dm = notForMeScopes("slack", observationFacts("slack", { ...OBSERVATIONS.slack, kind: "slack_dm", data: { channel: "D0001", ts: "1712.0002", user: "U0BOB", userName: "Bob", dm: true } }), "S");
    expect(dm.map((s) => s.id)).toEqual(["thread", "person", "kind"]);
    const once = notForMeScopes("gcal", observationFacts("gcal", { ...OBSERVATIONS.gcal, data: { seriesId: null } }), "S");
    expect(once.map((s) => s.id)).toEqual(["organiser"]);
  });

  it("leaves out what the source did not report, and offers nothing without facts or for another source", () => {
    expect(notForMeScopes("gmail", { kind: "gmail_thread", thread: "t1" }, "S").map((s) => s.id)).toEqual(["thread", "kind"]);
    expect(notForMeScopes("gmail", null, "S")).toEqual([]);
    expect(notForMeScopes("vault", { kind: "deadline" }, "S")).toEqual([]);
  });

  it("names an unknown kind in its own words", () => {
    expect(notForMeScopes("slack", { kind: "slack_huddle_note" }, "S").map((s) => s.rule)).toEqual(["every slack huddle note from Slack"]);
  });
});
