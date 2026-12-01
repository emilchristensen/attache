import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RulesAuditView } from "@attache/contracts";
import { startTestService, type TestService } from "./harness.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios, type ScenarioState } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";
import { writeRuleNote } from "../../src/rules/rule-note.ts";

// Each Gmail Source refresh starts a fake Claude Code process, which is slow while other suites share the machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

let svc: TestService;
let fx: FixtureServer;
let scenario: ScenarioState;
let clock: ManualClock;

beforeAll(async () => {
  fx = await startFixtureServer();
  scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  useFakeClaude(fx.url);
  clock = new ManualClock();
  svc = await startTestService({ clock });
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  const r = await svc.post("/connections/gmail/configure", { method: "claude-ai", fields: {} });
  expect(r.test).toMatchObject({ ok: true });
  await idle();
});
afterAll(async () => {
  await svc.stop();
  await fx.close();
});

/** Waits until no job runs, such as the first Source refresh that connecting starts. */
async function idle() {
  for (;;) {
    const busy = ((await svc.get("/jobs")) as Array<{ id: string; status: string }>).find((j) => j.status === "queued" || j.status === "running");
    if (!busy) return;
    await svc.waitJob(busy.id);
  }
}

async function refreshGmail() {
  await idle();
  const { job } = await svc.post("/connections/gmail/refresh");
  expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
}

const audit = () => svc.get<RulesAuditView>("/audit/rules");
const observations = async () => (await svc.get("/connections/gmail/disconnect-preview")).observations as number;
const openTitles = async () => ((await svc.get("/attention")).items as Array<{ title: string }>).map((i) => i.title);
const evidenceHits = async (q: string) => ((await svc.get(`/memory/search?q=${encodeURIComponent(q)}&area=evidence`)).hits as Array<{ relPath: string }>).map((h) => h.relPath);

/** Today's Gmail snapshot on this Machine, as the evidence folder holds it. */
function snapshots(): Map<string, string> {
  const dir = join(svc.dataDir, "evidence/connectors/gmail");
  return new Map(readdirSync(dir).map((f) => [f.slice(0, 10), readFileSync(join(dir, f), "utf8")] as const));
}
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

function addThread(id: string, from: string, subject: string, labels: string[] = []) {
  scenario.gmail.threads.set(id, [{ id: `${id}m1`, from, subject, labels: ["INBOX", "UNREAD", "IMPORTANT", ...labels], at: clock.now().getTime() - HOUR }]);
}

describe("Noise rules at intake", () => {
  it("an observation stored before the rule existed is marked removed on the next complete read, and its evidence stays", async () => {
    await refreshGmail();
    const firstDay = dayOf(clock.now());
    expect(await openTitles()).toContainEqual(expect.stringContaining("Contract renewal"));
    expect(snapshots().get(firstDay)).toContain("Contract renewal");
    const stored = await observations();

    clock.skip(DAY);
    const { relPath } = writeRuleNote(svc.app.memory, { words: "Gmail: mail from Mia is noise", kind: "noise", source: "gmail", conditions: [{ field: "sender", op: "is", value: "mia@client.example" }], origin: "not_for_me", reason: "Handled elsewhere" }, "user");
    await refreshGmail();

    // Its Inbox item resolved with it; the stored copy and yesterday's snapshot stay, and search still finds that.
    expect(await openTitles()).not.toContainEqual(expect.stringContaining("Contract renewal"));
    expect(await observations()).toBe(stored);
    expect(snapshots().get(firstDay)).toContain("Contract renewal");
    expect(snapshots().get(dayOf(clock.now()))).not.toContain("Contract renewal");
    expect((await evidenceHits("Contract renewal")).some((p) => p.startsWith(`evidence/connectors/gmail/${firstDay}`))).toBe(true);

    const rule = (await audit()).rules.find((r) => r.relPath === relPath)!;
    expect(rule).toMatchObject({ words: "Gmail: mail from Mia is noise", rule: { kind: "noise", source: "gmail", origin: { kind: "not_for_me" }, reason: "Handled elsewhere" }, matches: 1, warnings: [] });
    expect(rule.caught).toEqual([expect.objectContaining({ source: "gmail", from: "mia@client.example", subject: "Contract renewal", url: expect.stringContaining("thr1") })]);
  });

  it("a matching new observation reaches no observation, evidence snapshot, search or Inbox item, and a non-matching one is stored as before", async () => {
    // A rule the owner wrote by hand in the Rules area, picked up from the data folder.
    mkdirSync(join(svc.dataDir, "memory/rules"), { recursive: true });
    writeFileSync(
      join(svc.dataDir, "memory/rules/shop-news.md"),
      ["---", "id: hand-rule-shop", "type: rule", "title: \"Gmail: anything from shop.example is noise\"", "---", "# Gmail: anything from shop.example is noise", "", "## Current State", "- **Rule** (2026-12-01): noise", "- **Source** (2026-12-01): Gmail", "- **Conditions** (2026-12-01): sender domain ends with `shop.example`", ""].join("\n"),
    );
    await expect.poll(async () => (await audit()).rules.find((r) => r.relPath === "memory/rules/shop-news.md")?.rule?.id).toBe("hand-rule-shop");
    addThread("thr4", "Shop News <news@mail.shop.example>", "Big autumn sale");
    addThread("thr5", "Bob <bob@client.example>", "Quarterly numbers");
    const before = await observations();

    await refreshGmail();

    expect(await observations()).toBe(before + 1);
    const today = snapshots().get(dayOf(clock.now()))!;
    expect(today).not.toContain("Big autumn sale");
    expect(today).toContain("Quarterly numbers");
    expect(await evidenceHits("Big autumn sale")).toEqual([]);
    expect(await evidenceHits("Quarterly numbers")).not.toEqual([]);
    const open = await openTitles();
    expect(open).not.toContainEqual(expect.stringContaining("Big autumn sale"));
    expect(open).toContainEqual(expect.stringContaining("Quarterly numbers"));
    const shop = (await audit()).rules.find((r) => r.id === "hand-rule-shop")!;
    expect(shop).toMatchObject({ rule: { origin: { kind: "by_hand" }, reason: null }, matches: 1 });
    expect(shop.caught).toEqual([expect.objectContaining({ from: "news@mail.shop.example", subject: "Big autumn sale" })]);
  });

  it("rule notes are indexed, recallable and in the Change log", async () => {
    const hits = (await svc.get(`/memory/search?q=${encodeURIComponent("mail from Mia is noise")}&type=rule`)).hits as Array<{ relPath: string; area: string }>;
    expect(hits[0]).toMatchObject({ relPath: "memory/rules/gmail-mail-from-mia-is-noise.md", area: "memory" });
    const changes = (await svc.get("/memory/recent-changes")).changes as Array<{ relPath: string; kind: string; title: string }>;
    expect(changes).toContainEqual(expect.objectContaining({ relPath: "memory/rules/gmail-mail-from-mia-is-noise.md", kind: "create", title: "Gmail: mail from Mia is noise" }));
    // A rule is not a fact to check: the fact audit leaves the Rules area to the rules audit.
    const facts = (await svc.get("/memory/audit")).findings as Array<{ relPath: string }>;
    expect(facts.filter((f) => f.relPath.startsWith("memory/rules/"))).toEqual([]);
  });

  it("forgets caught entries after 7 days of housekeeping", async () => {
    clock.skip(6 * DAY);
    await clock.advance(60_000);
    expect((await audit()).rules.map((r) => r.matches)).toEqual([1, 1]);

    clock.skip(DAY + HOUR);
    await clock.advance(60_000);
    const after = await audit();
    expect(after.rules.map((r) => [r.matches, r.caught])).toEqual([
      [0, []],
      [0, []],
    ]);
    expect(after.keptDays).toBe(7);
  });

  it("names this Machine as the one whose caught list holds the matches when it reads the Connections", async () => {
    const view = await audit();
    expect(view.caughtOn).toMatchObject({ thisMachine: true, machine: { name: expect.any(String) } });
  });

  it("a Noise rule on Gmail's Promotions category keeps a promotion out and lets a primary email in", async () => {
    const { relPath } = writeRuleNote(svc.app.memory, { words: "Gmail: marketing emails", kind: "noise", source: "gmail", conditions: [{ field: "category", op: "is", value: "Promotions" }], origin: "typed" }, "user");
    addThread("thr6", "Rail Offers <offers@rail.example>", "Winter fares are here", ["CATEGORY_PROMOTIONS"]);
    addThread("thr7", "Eva Holm <eva@partner.example>", "Workshop agenda", ["CATEGORY_PERSONAL"]);

    await refreshGmail();

    const open = await openTitles();
    expect(open).not.toContainEqual(expect.stringContaining("Winter fares"));
    expect(open).toContainEqual(expect.stringContaining("Workshop agenda"));
    expect(snapshots().get(dayOf(clock.now()))).not.toContain("Winter fares");
    const marketing = (await audit()).rules.find((r) => r.relPath === relPath)!;
    expect(marketing).toMatchObject({ rule: { conditions: [{ field: "category", op: "is", value: "Promotions" }] }, matches: 1, warnings: [] });
    expect(marketing.caught).toEqual([expect.objectContaining({ from: "offers@rail.example", subject: "Winter fares are here" })]);
  });
});
