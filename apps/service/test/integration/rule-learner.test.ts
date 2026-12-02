import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DECISION_COUNT_PATH, type AttentionItemView, type DecisionTotals, type NotForMeAnswer, type ProposalView, type RulesAuditView } from "@attache/contracts";
import { startTestService, type TestService } from "./harness.ts";
import { gmailIntake } from "./gmail-intake.ts";
import { connectModel } from "./consolidation-kit.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installFixtureModel, type FixtureModel } from "../fixtures/fixture-model.ts";
import { installScenarios, type ScenarioState } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";

// Each Gmail Source refresh starts a fake Claude Code process, which is slow while other suites share the machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let svc: TestService;
let fx: FixtureServer;
let model: FixtureModel;
let scenario: ScenarioState;
let clock: ManualClock;
let gmail: ReturnType<typeof gmailIntake>;

beforeAll(async () => {
  fx = await startFixtureServer();
  model = installFixtureModel(fx);
  scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  useFakeClaude(fx.url);
  clock = new ManualClock();
  svc = await startTestService({ clock });
  gmail = gmailIntake(svc, scenario, clock);
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  expect((await svc.post("/connections/gmail/configure", { method: "claude-ai", fields: {} })).test).toMatchObject({ ok: true });
  await gmail.idle();
});
afterAll(async () => {
  await svc.stop();
  await fx.close();
});

const LEARNER = /rule learner inferred/;
let threads = 0;

/** New emails in one Gmail category, each from a sender at a domain of its own, read by a Source refresh: their open items. */
async function emails(category: string, count: number): Promise<AttentionItemView[]> {
  const subjects = Array.from({ length: count }, () => {
    const n = ++threads;
    gmail.addThread(`learn${n}`, `Sender ${n} <s${n}@domain${n}.example>`, `${category} mail ${n}`, [`CATEGORY_${category.toUpperCase()}`]);
    return `${category} mail ${n}`;
  });
  await gmail.refresh();
  const open = (await svc.get<{ items: AttentionItemView[] }>("/attention?state=open")).items;
  // Gmail raises each as "Reply to Sender N: <subject>".
  return subjects.map((s) => open.find((i) => i.title.endsWith(`: ${s}`))!);
}

/** Not for me at the email's sender, then wait for any learner run it queued. */
async function notForMe(item: AttentionItemView, reason?: string): Promise<NotForMeAnswer> {
  // A second between decisions, so "newest first" has one order.
  await clock.advance(1000);
  const answer = await svc.post<NotForMeAnswer>(`/attention/${item.id}/decision`, { decision: "not_for_me", scope: "sender", ...(reason ? { reason } : {}) });
  await gmail.idle();
  return answer;
}

const learned = async (status = "proposed") => (await svc.get<{ proposals: ProposalView[] }>(`/memory/proposals?status=${status}`)).proposals.filter((p) => p.rule);
const learnerJobs = async () => ((await svc.get("/jobs")) as Array<{ kind: string }>).filter((j) => j.kind === "rule-learner").length;
const learnerCalls = () => model.calls.filter((c) => LEARNER.test(c.system));

describe("The rule learner", () => {
  it("without a model, three Not for me decisions that point the same way propose nothing", async () => {
    const items = await emails("Social", 3);
    for (const i of items) await notForMe(i);
    expect(await learned()).toEqual([]);
    expect(await learnerJobs()).toBe(0);
    // Undo them, so the story below starts from no Not for me decisions.
    for (const i of items) await svc.post(`/attention/${i.id}/decision`, { decision: "reopen" });
    expect((await svc.get<RulesAuditView>("/audit/rules")).rules).toEqual([]);
  });

  it("two decisions do not make a Proposal; the third does, with the decisions behind it and the preview", async () => {
    await connectModel(svc, fx);
    const [a, b, c] = await emails("Promotions", 3);
    await notForMe(a!, "Never read these");
    await notForMe(b!);
    expect(await learned()).toEqual([]);
    expect(learnerCalls()).toEqual([]);

    const before = (await svc.get<DecisionTotals>(DECISION_COUNT_PATH)).proposals;
    await notForMe(c!, "Sales mail");
    const [p, ...more] = await learned();
    expect(more).toEqual([]);
    expect(p).toMatchObject({
      status: "proposed",
      proposedBy: "rule learner",
      noteTitle: "Gmail: category Promotions is noise",
      target: "(new rule: Gmail: category Promotions is noise)",
      reason: expect.stringContaining("3 of your Not for me decisions"),
      item: { action: "create", type: "rule", title: "Gmail: category Promotions is noise" },
      rule: { source: "gmail", conditionsText: "category is `Promotions`", plainWords: "Gmail: category is Promotions" },
    });
    expect(p!.item!.facts).toEqual(
      expect.arrayContaining([
        { subject: "Rule", value: "noise" },
        { subject: "Conditions", value: "category is `Promotions`" },
        { subject: "Origin", value: "Learned and accepted" },
        { subject: "Reason", value: "Learned from 3 Not for me decisions: Sales mail; Never read these" },
      ]),
    );
    // The decisions behind it, newest first: the email each one closed, never its body.
    expect(p!.rule!.decisions.map((d) => d.subject)).toEqual([c!.title, b!.title, a!.title]);
    expect(p!.rule!.decisions[0]).toMatchObject({ source: "gmail", from: expect.stringMatching(/^s\d+@domain\d+\.example$/), rule: expect.stringContaining("is noise"), at: expect.any(String) });
    // The same preview a typed rule gets: what it would have kept out of the last week's mail.
    expect(p!.rule!.preview).toMatchObject({ matches: 3, days: 7 });
    expect(p!.rule!.preview.examples.map((e) => e.subject).sort()).toEqual([a!, b!, c!].map((i) => i.title.replace(/^Reply to [^:]+: /, "")).sort());
    // It waits in Approvals and counts in the Decision count.
    expect((await svc.get<DecisionTotals>(DECISION_COUNT_PATH)).proposals).toBe(before + 1);
    // The model was asked with the rules and reasons, never with what the emails hold.
    const call = learnerCalls().at(-1)!;
    expect(call.user).toContain("Gmail: category is Promotions");
    expect(call.user).toContain("Never read these");
    expect(call.user).not.toContain(a!.title.replace(/^Reply to [^:]+: /, ""));
  });

  it("a decision more does not propose the same rule twice while it waits", async () => {
    const [d] = await emails("Promotions", 1);
    await notForMe(d!);
    expect((await learned()).length).toBe(1);
  });

  it("a model that says the owner's reasons contradict the rule proposes nothing", async () => {
    const asked = learnerCalls().length;
    const [a, b, c] = await emails("Updates", 3);
    await notForMe(a!);
    await notForMe(b!);
    await notForMe(c!, "Only this sender, the other updates matter");
    expect(learnerCalls().length).toBe(asked + 1);
    expect((await learned()).map((p) => p.rule!.plainWords)).toEqual(["Gmail: category is Promotions"]);
    // Housekeeping does not ask about it again while the same decisions stand behind it.
    await clock.advance(31_000);
    await gmail.idle();
    expect(learnerCalls().length).toBe(asked + 1);
  });

  it("Accept writes the rule note with origin learned, and intake applies it", async () => {
    const [p] = await learned();
    const applied = await svc.post<ProposalView>(`/memory/proposals/${p!.id}/apply`);
    expect(applied).toMatchObject({ status: "applied", target: expect.stringMatching(/^memory\/rules\/.+\.md$/) });
    const note = readFileSync(join(svc.dataDir, applied.target), "utf8");
    expect(note).toContain("Learned from these Not for me decisions:");
    const rule = (await svc.get<RulesAuditView>("/audit/rules")).rules.find((r) => r.relPath === applied.target)!;
    expect(rule.rule).toMatchObject({ kind: "noise", source: "gmail", words: "Gmail: category Promotions is noise", conditions: [{ field: "category", op: "is", value: "Promotions" }], origin: { kind: "learned" } });
    // A new Promotions email from a sender no Not for me named is kept out.
    gmail.addThread("learnafter", "Shop <deals@elsewhere.example>", "Weekend deals", ["CATEGORY_PROMOTIONS"]);
    await gmail.refresh();
    expect((await gmail.openTitles()).filter((t) => t.endsWith("Weekend deals"))).toEqual([]);
    const caught = (await svc.get<RulesAuditView>("/audit/rules")).rules.find((r) => r.relPath === applied.target)!.caught;
    expect(caught.map((c) => c.subject)).toContain("Weekend deals");
  });

  it("Reject blocks the same rule until three decisions newer than the rejection support it", async () => {
    const first = await emails("Forums", 3);
    for (const i of first) await notForMe(i);
    const [p] = (await learned()).filter((x) => x.rule!.plainWords === "Gmail: category is Forums");
    expect(p).toBeDefined();
    expect((await svc.post<ProposalView>(`/memory/proposals/${p!.id}/reject`)).status).toBe("rejected");
    await clock.advance(60_000);

    const newer = await emails("Forums", 3);
    await notForMe(newer[0]!);
    await notForMe(newer[1]!);
    expect((await learned()).filter((x) => x.rule!.plainWords === "Gmail: category is Forums")).toEqual([]);
    await notForMe(newer[2]!);
    const [again] = (await learned()).filter((x) => x.rule!.plainWords === "Gmail: category is Forums");
    expect(again).toBeDefined();
    expect(again!.id).not.toBe(p!.id);
    expect(again!.rule!.decisions).toHaveLength(6);
  });

  it("a waiting Proposal whose decisions an Undo took below three is withdrawn, and comes back with a new decision", async () => {
    const social = (ps: ProposalView[]) => ps.filter((x) => x.rule!.plainWords === "Gmail: category is Social");
    const [a, b, c] = await emails("Social", 3);
    for (const i of [a!, b!, c!]) await notForMe(i);
    const [waiting] = social(await learned());
    expect(waiting).toBeDefined();
    const before = (await svc.get<DecisionTotals>(DECISION_COUNT_PATH)).proposals;

    await svc.post(`/attention/${c!.id}/decision`, { decision: "reopen" });
    await gmail.idle();

    expect(social(await learned())).toEqual([]);
    // Withdrawn, not rejected: the owner never decided it, so it blocks nothing.
    expect(social(await learned("rejected"))).toEqual([]);
    expect((await svc.get<DecisionTotals>(DECISION_COUNT_PATH)).proposals).toBe(before - 1);
    await notForMe(c!);
    expect(social(await learned())).toHaveLength(1);
  });
});
