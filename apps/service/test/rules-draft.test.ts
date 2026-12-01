import { describe, expect, it } from "vitest";
import { readDraftAnswer, RuleDraftError } from "../src/rules/draft.ts";
import { unreadPlaces } from "../src/rules/preview.ts";

describe("readDraftAnswer: the model's answer checked against the vocabulary", () => {
  it.each([
    ["a plain answer", '{"source": "gmail", "conditions": "category is `Promotions`"}', { source: "gmail", conditions: [{ field: "category", op: "is", value: "Promotions" }] }],
    ["an answer in a code fence", '```json\n{"source": "slack", "conditions": "channel is one of `#a`, `#b`"}\n```', { source: "slack", conditions: [{ field: "channel", op: "is_one_of", values: ["#a", "#b"] }] }],
    ["a source by any case", '{"source": "GitHub", "conditions": "has bot author"}', { source: "github", conditions: [{ field: "bot", op: "has" }] }],
  ])("reads %s", (_, answer, expected) => {
    expect(readDraftAnswer(answer)).toEqual(expected);
  });

  it.each([
    ["a field outside the vocabulary", '{"source": "gmail", "conditions": "has unsubscribe header"}', /unsubscribe header/],
    ["an operator a field does not take", '{"source": "slack", "conditions": "channel ends with `releases`"}', /does not take "ends with"/],
    ["a source rules do not cover", '{"source": "notion", "conditions": "space is `X`"}', /no source/],
    ["the model's refusal", '{"refused": "Gmail does not say which emails are boring."}', /^Gmail does not say which emails are boring\.$/],
    ["an answer that is not JSON", "category is Promotions", /could not be read/],
    ["no conditions", '{"source": "gmail"}', /no conditions/],
  ])("fails on %s with a readable reason", (_, answer, reason) => {
    expect(() => readDraftAnswer(answer)).toThrow(RuleDraftError);
    expect(() => readDraftAnswer(answer)).toThrow(reason);
  });

  it("refuses another source than the fixed one", () => {
    expect(() => readDraftAnswer('{"source": "slack", "conditions": "channel is `#general`"}', "gmail")).toThrow("must be about Gmail, but the words read as Slack");
  });
});

describe("unreadPlaces: the places a Signal rule names that nothing read reports", () => {
  const read = [{ channel: ["C1", "general", "#general"] }, { channel: "C2" }];
  it.each([
    ["a watched channel by name", "signal", [{ field: "channel", op: "is", value: "#general" }], []],
    ["a watched channel by id", "signal", [{ field: "channel", op: "is", value: "C2" }], []],
    ["a channel nothing reads", "signal", [{ field: "channel", op: "is", value: "#releases" }], ["Attache doesn't read #releases. Add it in Connections."]],
    ["each unread value of a list", "signal", [{ field: "channel", op: "is_one_of", values: ["#general", "#a", "#b"] }], ["Attache doesn't read #a. Add it in Connections.", "Attache doesn't read #b. Add it in Connections."]],
    ["a person, which is no place", "signal", [{ field: "person", op: "is", value: "U9" }], []],
    ["a Noise rule", "noise", [{ field: "channel", op: "is", value: "#releases" }], []],
  ] as const)("%s", (_, kind, conditions, messages) => {
    expect(unreadPlaces({ kind, source: "slack", conditions: [...conditions] as never }, read).map((w) => w.message)).toEqual(messages);
  });
});
