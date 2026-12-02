import { describe, expect, it } from "vitest";
import type { RuleSource } from "@attache/contracts";
import type { Observation } from "../src/connectors/types.ts";
import { fromFacts, keptFacts, observationFacts } from "../src/rules/observation-facts.ts";

const obs = (kind: string, data: Record<string, unknown>, author?: string): Observation => ({ kind, externalId: "x1", title: "T", data, fingerprintParts: [], ...(author ? { author } : {}) });

/** Who or where an item came from, as the Audit's caught list, a rule's preview and a learned rule's decisions name it. */
describe("where an observation came from", () => {
  it.each<[string, RuleSource, Observation, string | null]>([
    ["a Gmail sender's address", "gmail", obs("gmail_thread", {}, "Shop News <News@Shop.example>"), "news@shop.example"],
    ["a Slack channel by its name", "slack", obs("slack_mention", { channel: "C1", channelName: "general", user: "U1", userName: "Mia Jensen" }, "Mia Jensen"), "#general"],
    ["a Slack direct message by its person", "slack", obs("slack_dm", { channel: "D1", user: "U1", userName: "Mia Jensen", dm: true }, "Mia Jensen"), "Mia Jensen"],
    ["a Slack message in a channel without a name, by its person", "slack", obs("slack_mention", { channel: "C2", user: "U2", userName: "Bob" }, "Bob"), "Bob"],
    ["a GitHub repository", "github", obs("review_request", { repo: "acme/web" }, "mia"), "acme/web"],
    ["a Jira project", "jira", obs("jira_work_item", { project: "ABC" }), "ABC"],
    ["a Confluence space", "confluence", obs("confluence_mention", { space: "ENG" }, "Nora"), "ENG"],
    ["a meeting's organiser", "gcal", obs("calendar_event", {}, "bob@client.example"), "bob@client.example"],
    ["nothing when the source did not say", "github", obs("review_request", {}), null],
  ])("%s", (_, source, o, from) => {
    // The same answer from an observation's facts and from what an Inbox item keeps of them.
    expect(fromFacts(source, observationFacts(source, o))).toBe(from);
    expect(fromFacts(source, keptFacts(source, o))).toBe(from);
  });
});
