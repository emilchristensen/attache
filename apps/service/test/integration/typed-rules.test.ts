import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AttentionItemView, NotForMeAnswer, RuleDraft, RuleSaveAnswer, RulesAuditView, RuleTyping } from "@attache/contracts";
import { startTestService, type TestService } from "./harness.ts";
import { gmailIntake } from "./gmail-intake.ts";
import { connectModel } from "./consolidation-kit.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installFixtureModel, type FixtureModel } from "../fixtures/fixture-model.ts";
import { installScenarios, type ScenarioState } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";

// Each Gmail and Slack Source refresh starts a fake Claude Code process, which is slow while other suites share the machine.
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
  // Slack watches one channel, C0000001 (#general); no Connection reads #bolia-releases.
  expect((await svc.post("/connections/slack/configure", { method: "claude-ai", fields: { channels: "C0000001" }, readScopes: ["dms", "mentions", "channels"] })).test).toMatchObject({ ok: true });
  await gmail.idle();
});
afterAll(async () => {
  await svc.stop();
  await fx.close();
});

const draft = (body: unknown) => svc.call<RuleDraft & { error?: { code: string; message: string } }>("POST", "/rules/draft", body);
const audit = () => svc.get<RulesAuditView>("/audit/rules");

/** The fixture model answers the next rule drafts with this reply, as a model would, until the returned function is called. */
function draftReplies(reply: unknown) {
  return model.respond((call) => (/Noise or Signal rule/.test(call.system) ? JSON.stringify(reply) : null));
}

describe("Typed rules", () => {
  it("without a model, a draft answers model_required and the typing state says so", async () => {
    const r = await draft({ words: "Gmail: marketing emails", kind: "noise" });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: "model_required" });
    expect(await svc.get<RuleTyping>("/rules/typing")).toEqual({ model: false, writable: true });
  });

  it("a draft answers the conditions, their plain words and a preview with its count and examples", async () => {
    await connectModel(svc, fx);
    expect(await svc.get<RuleTyping>("/rules/typing")).toEqual({ model: true, writable: true });
    gmail.addThread("thrbob", "Bob <bob@client.example>", "Quarterly numbers");
    await gmail.refresh();
    const stop = draftReplies({ source: "gmail", conditions: "sender domain ends with `client.example`" });
    try {
      const r = await draft({ words: "Mail from client.example", kind: "noise" });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        words: "Mail from client.example",
        kind: "noise",
        source: "gmail",
        conditions: [{ field: "sender_domain", op: "ends_with", value: "client.example" }],
        conditionsText: "sender domain ends with `client.example`",
        plainWords: "Gmail: sender domain ends with client.example",
        warnings: [],
      });
      // Mia's renewal and Bob's numbers came from client.example; the calendar invitation did not.
      expect(r.body.preview).toMatchObject({ matches: 2, days: 7 });
      expect(r.body.preview.examples.map((e) => e.subject).sort()).toEqual(["Contract renewal", "Quarterly numbers"]);
      expect(r.body.preview.examples[0]).toMatchObject({ source: "gmail", from: expect.stringContaining("@client.example"), url: expect.any(String), at: expect.any(String) });
      // The model was asked with the owner's words and the vocabulary, never with what the sources hold.
      const call = model.calls.filter((c) => /Noise or Signal rule/.test(c.system)).at(-1)!;
      expect(call.user).toContain("Mail from client.example");
      expect(call.user).toContain("sender domain");
      expect(call.user).not.toContain("Contract renewal");
    } finally {
      stop();
    }
  });

  it("a draft naming a field outside the vocabulary fails with a readable reason", async () => {
    const stop = draftReplies({ source: "gmail", conditions: "has unsubscribe header" });
    try {
      const r = await draft({ words: "Gmail: newsletters with an unsubscribe link", kind: "noise" });
      expect(r.status).toBe(422);
      expect(r.body.error).toMatchObject({ code: "draft_failed", message: expect.stringContaining("unsubscribe header") });
    } finally {
      stop();
    }
  });

  it("a draft whose words the model cannot turn into conditions fails with the model's reason", async () => {
    const stop = draftReplies({ refused: "Attache cannot tell which emails are marketing from what Gmail reports." });
    try {
      const r = await draft({ words: "Gmail: things I find boring", kind: "noise" });
      expect(r.status).toBe(422);
      expect(r.body.error).toMatchObject({ code: "draft_failed", message: expect.stringContaining("cannot tell") });
    } finally {
      stop();
    }
  });

  it("a draft for a fixed source refuses conditions on another source", async () => {
    const stop = draftReplies({ source: "slack", conditions: "channel is `#general`" });
    try {
      const r = await draft({ words: "Everything in #general", kind: "noise", source: "gmail" });
      expect(r.status).toBe(422);
      expect(r.body.error).toMatchObject({ code: "draft_failed", message: expect.stringContaining("Gmail") });
    } finally {
      stop();
    }
  });

  it("a Signal rule naming a channel no Connection reads carries the warning; one naming a watched channel does not", async () => {
    const slackRefresh = (await svc.post("/connections/slack/refresh")).job;
    expect((await svc.waitJob(slackRefresh.id)).job.status).toBe("succeeded");
    const unread = draftReplies({ source: "slack", conditions: "channel is `#bolia-releases`" });
    try {
      const r = await draft({ words: "Slack: everything in #bolia-releases", kind: "signal" });
      expect(r.status).toBe(200);
      expect(r.body.warnings).toEqual([{ code: "unread_place", message: "Attache doesn't read #bolia-releases. Add it in Connections." }]);
      expect(r.body.preview.matches).toBe(0);
    } finally {
      unread();
    }
    const watched = draftReplies({ source: "slack", conditions: "channel is `#general`" });
    try {
      const r = await draft({ words: "Slack: everything in #general", kind: "signal" });
      expect(r.status).toBe(200);
      expect(r.body.warnings).toEqual([]);
      expect(r.body.preview.matches).toBeGreaterThan(0);
    } finally {
      watched();
    }
    // A Noise rule is never warned: keeping out what Attache does not read is harmless.
    const noise = draftReplies({ source: "slack", conditions: "channel is `#bolia-releases`" });
    try {
      expect((await draft({ words: "Slack: nothing from #bolia-releases", kind: "noise" })).body.warnings).toEqual([]);
    } finally {
      noise();
    }
  });

  it("the Audit warns about a saved Signal rule naming a place no Connection reads, as its draft did", async () => {
    const save = (words: string, kind: "noise" | "signal", conditions: string) => svc.post<RuleSaveAnswer>("/rules", { words, kind, source: "slack", conditions });
    const unread = await save("Slack: everything in #bolia-releases", "signal", "channel is `#bolia-releases`");
    const watched = await save("Slack: everything in #general", "signal", "channel is `#general`");
    const noise = await save("Slack: nothing from #bolia-releases", "noise", "channel is `#bolia-releases`");
    try {
      const warning = { code: "unread_place", message: "Attache doesn't read #bolia-releases. Add it in Connections." };
      expect(unread.rule.warnings).toEqual([warning]);
      const listed = (await audit()).rules;
      const warningsOf = (relPath: string) => listed.find((r) => r.relPath === relPath)!.warnings;
      expect(warningsOf(unread.rule.relPath)).toEqual([warning]);
      expect(warningsOf(watched.rule.relPath)).toEqual([]);
      expect(warningsOf(noise.rule.relPath)).toEqual([]);
    } finally {
      for (const saved of [unread, watched, noise]) await svc.call("DELETE", `/rules/${encodeURIComponent(saved.rule.rule!.id)}`);
    }
  });

  it("POST /rules saves the confirmed draft as a typed rule note, and intake applies it", async () => {
    gmail.addThread("thrshop", "Shop <news@shop.example>", "Spring sale");
    await gmail.refresh();
    expect(await gmail.openTitles()).toContainEqual(expect.stringContaining("Spring sale"));

    const saved = await svc.post<RuleSaveAnswer>("/rules", { words: "Gmail: mail from shop.example", kind: "noise", source: "gmail", conditions: "sender domain ends with `shop.example`" });
    expect(saved.rule).toMatchObject({ words: "Gmail: mail from shop.example", rule: { kind: "noise", source: "gmail", origin: { kind: "typed" } }, warnings: [] });
    expect(saved.rule.relPath).toMatch(/^memory\/rules\//);

    gmail.addThread("thrshop2", "Shop <deals@shop.example>", "Summer sale");
    await gmail.refresh();
    const titles = await gmail.openTitles();
    expect(titles).not.toContainEqual(expect.stringContaining("Summer sale"));
    expect(titles).not.toContainEqual(expect.stringContaining("Spring sale"));
    const rule = (await audit()).rules.find((r) => r.relPath === saved.rule.relPath)!;
    expect(rule.caught.map((c) => c.subject).sort()).toEqual(["Spring sale", "Summer sale"]);
  });

  it("POST /rules refuses conditions outside the vocabulary and writes nothing", async () => {
    const before = (await audit()).rules.length;
    const r = await svc.call("POST", "/rules", { words: "Gmail: bulk mail", kind: "noise", source: "gmail", conditions: "bulk is `yes`" });
    expect(r.status).toBe(400);
    expect((await audit()).rules).toHaveLength(before);
  });

  it("Not for me with a rule in the owner's own words saves that wider rule and closes the item and every other one it matches", async () => {
    gmail.addThread("thrpromo1", "Deals <deals@outlet.example>", "Weekend offers", ["CATEGORY_PROMOTIONS"]);
    gmail.addThread("thrpromo2", "Club <club@store.example>", "Member points", ["CATEGORY_PROMOTIONS"]);
    await gmail.refresh();
    const items = (await svc.get<{ items: AttentionItemView[] }>("/attention")).items;
    const offers = items.find((i) => i.title.includes("Weekend offers"))!;
    const points = items.find((i) => i.title.includes("Member points"))!;

    const answer = await svc.post<NotForMeAnswer>(`/attention/${offers.id}/decision`, { decision: "not_for_me", rule: { words: "Gmail: marketing emails", conditions: "category is `Promotions`" }, reason: "Never read them" });
    expect(answer.item.state).toBe("dismissed");
    expect(answer.closed).toEqual([points.id]);
    expect(answer.rule).toMatchObject({ title: "Gmail: marketing emails", rule: "category is Promotions" });
    const rule = (await audit()).rules.find((r) => r.relPath === answer.rule.relPath)!;
    expect(rule.rule).toMatchObject({ kind: "noise", source: "gmail", conditions: [{ field: "category", op: "is", value: "Promotions" }], origin: { kind: "not_for_me" }, reason: "Never read them" });

    // Undo removes the rule and reopens both.
    await svc.post(`/attention/${offers.id}/decision`, { decision: "reopen" });
    expect((await audit()).rules.find((r) => r.relPath === answer.rule.relPath)).toBeUndefined();
    const open = await gmail.openTitles();
    expect(open).toContainEqual(expect.stringContaining("Weekend offers"));
    expect(open).toContainEqual(expect.stringContaining("Member points"));
  });

  it("Not for me refuses own-words conditions outside the item's source vocabulary", async () => {
    const item = (await svc.get<{ items: AttentionItemView[] }>("/attention")).items.find((i) => i.title.includes("Weekend offers"))!;
    const r = await svc.call("POST", `/attention/${item.id}/decision`, { decision: "not_for_me", rule: { words: "Everything in #general", conditions: "channel is `#general`" } });
    expect(r.status).toBe(400);
  });
});
