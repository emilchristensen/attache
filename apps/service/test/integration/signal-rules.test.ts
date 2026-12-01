import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AttentionItemView, BriefingView, RulesAuditView } from "@attache/contracts";
import { startTestService, type TestService } from "./harness.ts";
import { gmailIntake } from "./gmail-intake.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios, type ScenarioState } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";
import { installFixtureModel, type FixtureModel } from "../fixtures/fixture-model.ts";
import { connectModel } from "./consolidation-kit.ts";
import { writeRuleNote, type RuleNoteDraft } from "../../src/rules/rule-note.ts";

// Each Gmail Source refresh starts a fake Claude Code process, which is slow while other suites share the machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const HOUR = 60 * 60_000;

let svc: TestService;
let fx: FixtureServer;
let scenario: ScenarioState;
let clock: ManualClock;
let gmail: ReturnType<typeof gmailIntake>;
let model: FixtureModel;

beforeAll(async () => {
  fx = await startFixtureServer();
  model = installFixtureModel(fx);
  scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  useFakeClaude(fx.url);
  clock = new ManualClock();
  svc = await startTestService({ clock });
  gmail = gmailIntake(svc, scenario, clock);
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  const r = await svc.post("/connections/gmail/configure", { method: "claude-ai", fields: {} });
  expect(r.test).toMatchObject({ ok: true });
  await gmail.idle();
});
afterAll(async () => {
  await svc.stop();
  await fx.close();
});

const openItems = async () => (await svc.get("/attention")).items as AttentionItemView[];
const itemTitled = async (words: string) => (await openItems()).find((i) => i.title.includes(words));
const audit = () => svc.get<RulesAuditView>("/audit/rules");
const rule = (draft: Omit<RuleNoteDraft, "origin"> & Partial<Pick<RuleNoteDraft, "origin">>) => writeRuleNote(svc.app.memory, { origin: "typed", ...draft }, "user");

async function briefing(): Promise<BriefingView> {
  const { job } = await svc.post("/briefings", { kind: "manual" });
  expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
  return (await svc.get("/briefings/latest")).briefing as BriefingView;
}

/** A thread the Gmail Connection raises no item for: read, not marked important, its latest message from someone else. */
function addQuietThread(id: string, from: string, subject: string) {
  scenario.gmail.threads.set(id, [{ id: `${id}m1`, from, subject, labels: ["INBOX"], at: clock.now().getTime() - HOUR }]);
}

describe("Signal rules at intake", () => {
  it("a Signal rule raises a Followed item for an observation the Connection gave no attention, and its match is in the Audit", async () => {
    addQuietThread("sig1", "Release Bot <releases@bolia.example>", "Release 4.2 is out");
    await gmail.refresh();
    expect(await itemTitled("Release 4.2")).toBeUndefined();

    const { id } = rule({ words: "Gmail: release notes from bolia.example", kind: "signal", source: "gmail", conditions: [{ field: "sender_domain", op: "ends_with", value: "bolia.example" }] });
    await gmail.refresh();

    const item = await itemTitled("Release 4.2");
    expect(item).toMatchObject({ kind: "signal_match", sourceKind: "gmail", signalRule: id, state: "open", url: expect.stringContaining("sig1"), summary: "From Release Bot", why: "Your Signal rule matched it: Gmail: release notes from bolia.example." });
    const entry = (await audit()).rules.find((r) => r.id === id)!;
    expect(entry).toMatchObject({ matches: 1 });
    expect(entry.caught).toEqual([expect.objectContaining({ from: "releases@bolia.example", subject: "Release 4.2 is out" })]);
  });

  it("an item the Connection already raised keeps its kind and gains the rule's id", async () => {
    gmail.addThread("sig2", "Mia Jensen <mia@bolia.example>", "Release sign-off");
    await gmail.refresh();

    const item = await itemTitled("Release sign-off");
    const { rules } = await audit();
    expect(item).toMatchObject({ kind: "pending_reply", signalRule: rules.find((r) => r.words === "Gmail: release notes from bolia.example")!.id });
  });

  it("an item no Signal rule matches carries none", async () => {
    expect(await itemTitled("Contract renewal")).toMatchObject({ kind: "pending_reply", signalRule: null });
  });
});

describe("Noise and Signal on the same observation", () => {
  it("the narrower rule wins, and Signal wins a tie", async () => {
    // A narrower Noise rule (a sender) beats a wider Signal rule (the domain).
    const wideSignal = rule({ words: "Gmail: anything from vendor.example", kind: "signal", source: "gmail", conditions: [{ field: "sender_domain", op: "ends_with", value: "vendor.example" }] });
    const narrowNoise = rule({ words: "Gmail: the vendor's newsletter is noise", kind: "noise", source: "gmail", conditions: [{ field: "sender", op: "is", value: "news@vendor.example" }] });
    addQuietThread("tie1", "Vendor News <news@vendor.example>", "Vendor monthly digest");
    // A narrower Signal rule (a sender) beats a wider Noise rule (the domain).
    const wideNoise = rule({ words: "Gmail: anything from agency.example is noise", kind: "noise", source: "gmail", conditions: [{ field: "sender_domain", op: "ends_with", value: "agency.example" }] });
    const narrowSignal = rule({ words: "Gmail: mail from Ida at the agency", kind: "signal", source: "gmail", conditions: [{ field: "sender", op: "is", value: "ida@agency.example" }] });
    addQuietThread("tie2", "Ida <ida@agency.example>", "Campaign brief");
    // The same sender in both: Signal wins the tie.
    const tieNoise = rule({ words: "Gmail: mail from Ole is noise", kind: "noise", source: "gmail", conditions: [{ field: "sender", op: "is", value: "ole@studio.example" }] });
    const tieSignal = rule({ words: "Gmail: mail from Ole", kind: "signal", source: "gmail", conditions: [{ field: "sender", op: "is", value: "ole@studio.example" }] });
    addQuietThread("tie3", "Ole <ole@studio.example>", "Studio schedule");

    await gmail.refresh();

    expect(await itemTitled("Vendor monthly digest")).toBeUndefined();
    expect(await itemTitled("Campaign brief")).toMatchObject({ kind: "signal_match", signalRule: narrowSignal.id });
    expect(await itemTitled("Studio schedule")).toMatchObject({ kind: "signal_match", signalRule: tieSignal.id });
    const matches = new Map((await audit()).rules.map((r) => [r.id, r.caught.map((c) => c.subject)]));
    expect(matches.get(narrowNoise.id)).toEqual(["Vendor monthly digest"]);
    expect(matches.get(wideSignal.id)).toEqual([]);
    expect(matches.get(narrowSignal.id)).toEqual(["Campaign brief"]);
    expect(matches.get(wideNoise.id)).toEqual([]);
    expect(matches.get(tieSignal.id)).toEqual(["Studio schedule"]);
    expect(matches.get(tieNoise.id)).toEqual([]);
  });

  it("a Followed item resolves once no Signal rule matches its observation", async () => {
    const id = (await audit()).rules.find((r) => r.words === "Gmail: mail from Ole")!.id!;
    expect(await svc.call("DELETE", `/rules/${encodeURIComponent(id)}`)).toMatchObject({ status: 200 });
    await gmail.refresh();
    // The Noise rule on the same sender now decides alone.
    expect(await itemTitled("Studio schedule")).toBeUndefined();
  });
});

describe("The Daily Briefing and Signal rules", () => {
  it("without a model, Signal-matched items lead the picks, the first of them the lead", async () => {
    const open = await openItems();
    const followed = open.filter((i) => i.signalRule).map((i) => i.id);
    expect(followed.length).toBeGreaterThanOrEqual(2);
    // In the service's own order a Connection's pending reply comes before a Followed item: the Signal match is what moves them up.
    expect(open.slice(0, followed.length).map((i) => i.id)).not.toEqual(followed);

    const b = await briefing();

    expect(b.topPicks.slice(0, followed.length)).toEqual(followed);
    expect(b.lead?.itemId).toBe(followed[0]);
  });

  it("with a model, the briefing prompt names the Signal rules' plain words and no Noise rule's", async () => {
    await connectModel(svc, fx);
    const before = model.calls.length;

    await briefing();

    const asked = model.calls.slice(before).find((c) => /briefings/.test(c.system));
    expect(asked?.user).toContain("Gmail: release notes from bolia.example");
    expect(asked?.user).toContain("Gmail: mail from Ida at the agency");
    expect(asked?.user).not.toContain("is noise");
  });
});
