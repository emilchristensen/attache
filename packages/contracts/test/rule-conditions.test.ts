import { describe, expect, it } from "vitest";
import { conditionsText, parseConditions, ruleFieldsAndFlags, type RuleCondition, type RuleSource } from "../src/index.ts";

describe("rule conditions as a rule note writes them", () => {
  const cases: Array<[RuleSource, string, RuleCondition[]]> = [
    ["gmail", "sender is `news@shop.example`", [{ field: "sender", op: "is", value: "news@shop.example" }]],
    ["gmail", "sender domain ends with `shop.example` and kind is `gmail_thread`", [{ field: "sender_domain", op: "ends_with", value: "shop.example" }, { field: "kind", op: "is", value: "gmail_thread" }]],
    ["slack", "channel is one of `#bolia-releases`, `#deploys`", [{ field: "channel", op: "is_one_of", values: ["#bolia-releases", "#deploys"] }]],
    ["slack", "thread is `C0001:1712.0000`", [{ field: "thread", op: "is", value: "C0001:1712.0000" }]],
    ["github", "repository is `acme/shop` and label is `dependencies`", [{ field: "repository", op: "is", value: "acme/shop" }, { field: "label", op: "is", value: "dependencies" }]],
    ["jira", "project is `OPS`", [{ field: "project", op: "is", value: "OPS" }]],
    ["confluence", "space is `ENG` and author is `Mia Jensen`", [{ field: "space", op: "is", value: "ENG" }, { field: "author", op: "is", value: "Mia Jensen" }]],
    ["gcal", "organiser is `boss@client.example`", [{ field: "organiser", op: "is", value: "boss@client.example" }]],
    ["gmail", "category is one of `Promotions`, `Social`", [{ field: "category", op: "is_one_of", values: ["Promotions", "Social"] }]],
    ["slack", "channel is `#deploys` and has bot author", [{ field: "channel", op: "is", value: "#deploys" }, { field: "bot", op: "has" }]],
    ["slack", "has direct message flag and person is `Bob`", [{ field: "dm", op: "has" }, { field: "person", op: "is", value: "Bob" }]],
    ["github", "has bot author and repository is `acme/shop`", [{ field: "bot", op: "has" }, { field: "repository", op: "is", value: "acme/shop" }]],
    ["jira", "issue type is `Bug` and label is `noise` and reporter is `Mia Jensen`", [{ field: "issue_type", op: "is", value: "Bug" }, { field: "label", op: "is", value: "noise" }, { field: "reporter", op: "is", value: "Mia Jensen" }]],
    ["gcal", "series is `7kq2rs0abc`", [{ field: "series", op: "is", value: "7kq2rs0abc" }]],
  ];
  it.each(cases)("%s: %s", (source, text, conditions) => {
    expect(parseConditions(source, text)).toEqual({ ok: true, conditions });
    expect(conditionsText(source, conditions)).toBe(text);
  });

  it("reads field and operator words in any case and with extra spaces", () => {
    expect(parseConditions("gmail", "  Sender Domain  ENDS WITH `shop.example`  AND  Kind IS `gmail_thread` ")).toEqual({
      ok: true,
      conditions: [{ field: "sender_domain", op: "ends_with", value: "shop.example" }, { field: "kind", op: "is", value: "gmail_thread" }],
    });
  });

  const refused: Array<[string, RuleSource, string, RegExp]> = [
    ["nothing", "gmail", "", /no conditions/i],
    ["a field the source does not have", "gmail", "channel is `#general`", /Gmail has no field "channel is `#general`"|field/i],
    ["an operator the field does not take", "gmail", "sender ends with `shop.example`", /sender.*ends with/i],
    ["has on a field that is not a flag", "gmail", "has sender", /flag/i],
    ["is on a flag", "github", "bot author is `true`", /does not take/i],
    ["a flag the source does not read", "jira", "has bot author", /flag/i],
    ["a value without backticks", "gmail", "sender is news@shop.example", /backticks/i],
    ["an empty value", "gmail", "sender is ``", /empty/i],
    ["one value where one of needs a list", "slack", "channel is one of", /backticks/i],
    ["two values for is", "slack", "channel is `#a`, `#b`", /and|one value/i],
    ["words after a condition", "gmail", "sender is `a@b.example` or kind is `x`", /and/i],
    ["an unclosed value", "gmail", "sender is `a@b.example", /backtick/i],
  ];
  it.each(refused)("refuses %s", (_name, source, text, message) => {
    const r = parseConditions(source, text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(message);
  });

  it("never writes a value that would not read back", () => {
    expect(() => conditionsText("gmail", [{ field: "sender", op: "is", value: "a`b" }])).toThrow(/backtick/i);
    expect(() => conditionsText("gmail", [{ field: "channel", op: "is", value: "x" }])).toThrow(/field/i);
  });
});

describe("a source's vocabulary as people write it", () => {
  it.each<[RuleSource, string[], string[]]>([
    ["gmail", ["thread", "sender", "sender domain", "category", "kind"], []],
    ["slack", ["thread", "person", "channel", "kind"], ["bot author", "direct message flag"]],
    ["github", ["item", "author", "repository", "label", "kind"], ["bot author"]],
  ])("%s: fields that take a value, then flags written with has", (source, fields, flags) => {
    const v = ruleFieldsAndFlags(source);
    expect(v.fields.map((f) => f.label)).toEqual(fields);
    expect(v.flags.map((f) => f.label)).toEqual(flags);
  });
});

