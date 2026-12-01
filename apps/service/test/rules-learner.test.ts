import { describe, expect, it } from "vitest";
import type { RuleCondition, RuleSource } from "@attache/contracts";
import { learnRules, stillSupported, LEARNER_MIN_DECISIONS, LEARNER_WINDOW_DAYS, type LearnerDecision, type LearnerInput } from "../src/rules/learner.ts";
import type { MatchableRule } from "../src/rules/matcher.ts";
import type { RuleFacts } from "../src/rules/observation-facts.ts";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY = 24 * 60 * 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const is = (field: string, value: string): RuleCondition => ({ field, op: "is", value });
const oneOf = (field: string, ...values: string[]): RuleCondition => ({ field, op: "is_one_of", values });
const endsWith = (field: string, value: string): RuleCondition => ({ field, op: "ends_with", value });

let n = 0;
/** A Not for me decision at one scope, on one item that reported `facts`, `age` ago. */
function decision(conditions: RuleCondition[], facts: RuleFacts, age = DAY, source: RuleSource = "gmail"): LearnerDecision {
  const id = `nfm-${++n}`;
  return { rule: { id, words: `rule ${id}`, source, conditions }, at: ago(age), reason: null, items: [{ facts, subject: `Subject ${id}`, from: null }] };
}

/** A Promotions email from `sender`, decided Not for me at its sender. */
const promo = (sender: string, age = DAY) => decision([is("sender", sender)], { kind: "gmail_thread", thread: `thr-${sender}`, sender, sender_domain: sender.split("@")[1]!, category: "Promotions" }, age);

const input = (decisions: LearnerDecision[], more: Partial<LearnerInput> = {}): LearnerInput => ({ decisions, rules: decisions.map((d) => ({ id: d.rule.id, kind: "noise", source: d.rule.source, conditions: d.rule.conditions })), decided: [], waiting: [], now: NOW, ...more });
const learned = (i: LearnerInput) => learnRules(i).map((c) => ({ source: c.source, conditions: c.conditions, decisions: c.decisions.length }));
const PROMOTIONS = [{ source: "gmail", conditions: [is("category", "Promotions")], decisions: 3 }];
const rule = (id: string, kind: "noise" | "signal", ...conditions: RuleCondition[]): MatchableRule => ({ id, kind, source: "gmail", conditions });

describe("the rule learner's candidates", () => {
  it("names its limits as constants", () => {
    expect(LEARNER_MIN_DECISIONS).toBe(3);
    expect(LEARNER_WINDOW_DAYS).toBe(30);
  });

  const three = () => [promo("a@one.example"), promo("b@two.example"), promo("c@three.example")];
  const cases: Array<[string, () => LearnerInput, unknown[]]> = [
    ["three decisions from different narrower rules share a wider condition", () => input(three()), PROMOTIONS],
    ["two are under the limit", () => input(three().slice(0, 2)), []],
    ["four are over it, and all four stand behind the rule", () => input([...three(), promo("d@four.example")]), [{ ...PROMOTIONS[0], decisions: 4 }]],
    ["a decision exactly 30 days old still counts", () => input([promo("a@one.example", 30 * DAY), promo("b@two.example"), promo("c@three.example")]), PROMOTIONS],
    ["a decision just over 30 days old does not", () => input([promo("a@one.example", 30 * DAY + 60_000), promo("b@two.example"), promo("c@three.example")]), []],
    [
      "three decisions from one narrower rule are one",
      () => input([promo("a@one.example"), promo("a@one.example"), promo("a@one.example")]),
      [],
    ],
    [
      "a narrower rule that closed three items is one decision",
      () => input([{ ...promo("a@one.example"), items: ["x", "y", "z"].map((t) => ({ facts: { kind: "gmail_thread", thread: t, sender: `${t}@${t}.example`, sender_domain: `${t}.example`, category: "Promotions" }, subject: t, from: null })) }]),
      [],
    ],
    ["a rule that already covers it", () => input(three(), { rules: [rule("r", "noise", is("category", "Promotions"))] }), []],
    ["a wider rule that already covers it", () => input(three(), { rules: [rule("r", "noise", oneOf("category", "Promotions", "Social"))] }), []],
    ["a Signal rule on the same condition covers it too", () => input(three(), { rules: [rule("r", "signal", is("category", "promotions"))] }), []],
    ["a narrower existing rule does not cover it", () => input(three(), { rules: [rule("r", "noise", is("category", "Promotions"), endsWith("sender_domain", "one.example"))] }), PROMOTIONS],
    ["the same rule waiting in Approvals is not proposed twice", () => input(three(), { waiting: [{ source: "gmail", conditions: [is("category", "Promotions")] }] }), []],
    ["a rejection newer than the decisions blocks it", () => input(three(), { decided: [{ source: "gmail", conditions: [is("category", "Promotions")], at: ago(DAY / 2) }] }), []],
    [
      "two decisions newer than the rejection are not enough",
      () => input([...three(), promo("d@four.example", DAY / 4), promo("e@five.example", DAY / 4)], { decided: [{ source: "gmail", conditions: [is("category", "Promotions")], at: ago(DAY / 2) }] }),
      [],
    ],
    [
      "three decisions newer than the rejection propose it again",
      () => input([...three(), promo("d@four.example", DAY / 4), promo("e@five.example", DAY / 4), promo("f@six.example", DAY / 4)], { decided: [{ source: "gmail", conditions: [is("category", "Promotions")], at: ago(DAY / 2) }] }),
      [{ ...PROMOTIONS[0], decisions: 6 }],
    ],
    [
      "a rejection of another rule blocks nothing",
      () => input(three(), { decided: [{ source: "gmail", conditions: [is("category", "Social")], at: ago(DAY / 2) }] }),
      PROMOTIONS,
    ],
    [
      "three senders at one domain make a sender domain rule",
      () => input(["a", "b", "c"].map((s) => decision([is("sender", `${s}@shop.example`)], { kind: "gmail_thread", thread: `t-${s}`, sender: `${s}@shop.example`, sender_domain: "shop.example" }))),
      [{ source: "gmail", conditions: [endsWith("sender_domain", "shop.example")], decisions: 3 }],
    ],
    [
      "three threads from one sender make a sender rule, the narrowest wider rule the same decisions support",
      () => input(["t1", "t2", "t3"].map((t) => decision([is("thread", t)], { kind: "gmail_thread", thread: t, sender: "news@shop.example", sender_domain: "shop.example", category: "Promotions" }))),
      [{ source: "gmail", conditions: [is("sender", "news@shop.example")], decisions: 3 }],
    ],
    [
      "nothing in common but the kind is never a rule: everything of a type is Not for me's own scope",
      () => input(["a@one.example", "b@two.example", "c@three.example"].map((s) => decision([is("sender", s)], { kind: "gmail_thread", thread: `t-${s}`, sender: s, sender_domain: s.split("@")[1]! }))),
      [],
    ],
    [
      "GitHub: three pull requests in one repository, each a label of its own",
      () =>
        input(
          [1, 2, 3].map((i) => decision([is("item", `acme/web#${i}`)], { kind: "review_request", item: `acme/web#${i}`, author: `dev${i}`, repository: "acme/web", label: [`l${i}`] }, DAY, "github")),
        ),
      [{ source: "github", conditions: [is("repository", "acme/web")], decisions: 3 }],
    ],
    [
      "Slack: a channel's id is the value a rule names, whatever the facts call it",
      () => input(["U1", "U2", "U3"].map((u) => decision([is("person", u)], { kind: "slack_channel_message", thread: `C9:${u}`, person: [u], channel: ["C9", "releases", "#releases"], bot: true }, DAY, "slack"))),
      [{ source: "slack", conditions: [is("channel", "C9")], decisions: 3 }],
    ],
    [
      "a decision whose items are gone counts by its own conditions",
      () => input(["a", "b", "c"].map((s) => ({ ...decision([is("category", "Promotions"), is("sender", `${s}@x.example`)], {}), items: [] }))),
      PROMOTIONS,
    ],
  ];
  it.each(cases)("%s", (_name, make, expected) => {
    expect(learned(make())).toEqual(expected);
  });

  it("answers the decisions behind a candidate newest first, and never a Signal rule", () => {
    const [c] = learnRules(input([promo("a@one.example", 3 * DAY), promo("b@two.example", DAY), promo("c@three.example", 2 * DAY)]));
    expect(c!.decisions.map((d) => d.at)).toEqual([ago(DAY), ago(2 * DAY), ago(3 * DAY)]);
    expect(c).not.toHaveProperty("kind");
  });
});

describe("a waiting learned rule's support", () => {
  const promotions = { source: "gmail" as const, conditions: [is("category", "Promotions")] };
  it.each<[string, () => LearnerDecision[], boolean]>([
    ["three decisions from different narrower rules keep it", () => [promo("a@one.example"), promo("b@two.example"), promo("c@three.example")], true],
    ["two, after an Undo took the third, do not", () => [promo("a@one.example"), promo("b@two.example")], false],
    ["a decision out of the window does not count", () => [promo("a@one.example", 31 * DAY), promo("b@two.example"), promo("c@three.example")], false],
    ["a decision on another source does not count", () => [promo("a@one.example"), promo("b@two.example"), decision([is("channel", "C1")], { kind: "slack_channel_message", category: "Promotions" }, DAY, "slack")], false],
  ])("%s", (_, decisions, kept) => {
    expect(stillSupported(decisions(), promotions, NOW)).toBe(kept);
  });
});
