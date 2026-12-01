import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RecentChangeView, RuleAuditEntry, RulesAuditView } from "@attache/contracts";
import { brainFile, startTestService, type TestService } from "./harness.ts";
import { gmailIntake } from "./gmail-intake.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";
import { writeRuleNote } from "../../src/rules/rule-note.ts";

// Each Gmail Source refresh starts a fake Claude Code process, which is slow while other suites share the machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let svc: TestService;
let fx: FixtureServer;
let gmail: ReturnType<typeof gmailIntake>;
/** Every event the service sent, in order. */
const events: string[] = [];

beforeAll(async () => {
  fx = await startFixtureServer();
  const scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  useFakeClaude(fx.url);
  const clock = new ManualClock();
  svc = await startTestService({ clock });
  gmail = gmailIntake(svc, scenario, clock);
  svc.app.bus.on("event", (e: { type: string }) => events.push(e.type));
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  const r = await svc.post("/connections/gmail/configure", { method: "claude-ai", fields: {} });
  expect(r.test).toMatchObject({ ok: true });
  await gmail.idle();
  gmail.addThread("shop1", "Shop News <news@shop.example>", "Weekly deals");
  gmail.addThread("shop2", "Shop Billing <billing@shop.example>", "Your invoice");
});
afterAll(async () => {
  await svc.stop();
  await fx.close();
});

const audit = () => svc.get<RulesAuditView>("/audit/rules");
const ruleAt = async (relPath: string) => (await audit()).rules.find((r) => r.relPath === relPath);
const changesOf = async (relPath: string) => ((await svc.get("/memory/recent-changes")).changes as RecentChangeView[]).filter((c) => c.relPath === relPath);
const rulePath = (id: string) => `/rules/${encodeURIComponent(id)}`;

/** A Noise rule for everything from shop.example, as Not for me would write it. */
function shopRule(): { id: string; relPath: string } {
  const { relPath } = writeRuleNote(svc.app.memory, { words: "Gmail: anything from shop.example is noise", kind: "noise", source: "gmail", conditions: [{ field: "sender_domain", op: "ends_with", value: "shop.example" }], origin: "not_for_me", reason: "Shop mail" }, "user");
  const id = svc.app.rules.notes().find((n) => n.relPath === relPath)!.rule!.id;
  return { id, relPath };
}

describe("Narrowing a rule (PUT /rules/:id)", () => {
  let rule: { id: string; relPath: string };

  it("replaces its conditions in the note, lists the change in the Change log and changes what intake keeps out", async () => {
    rule = shopRule();
    await gmail.refresh();
    expect(await gmail.openTitles()).not.toContainEqual(expect.stringContaining("Your invoice"));
    expect((await ruleAt(rule.relPath))!.matches).toBe(2);
    events.length = 0;

    const out = await svc.put<{ rule: RuleAuditEntry }>(rulePath(rule.id), { conditions: "sender is `news@shop.example`" });

    expect(out.rule).toMatchObject({ id: rule.id, relPath: rule.relPath, rule: { conditions: [{ field: "sender", op: "is", value: "news@shop.example" }] }, warnings: [] });
    expect(brainFile(svc, rule.relPath)).toContain("**Conditions** (");
    expect(brainFile(svc, rule.relPath)).toContain("sender is `news@shop.example`");
    expect(events).toContain("rules.changed");
    expect((await changesOf(rule.relPath))[0]).toMatchObject({ kind: "correct", subject: "Conditions", oldValue: "sender domain ends with `shop.example`", newValue: "sender is `news@shop.example`", revert: { allowed: true } });

    await gmail.refresh();
    const open = await gmail.openTitles();
    expect(open).toContainEqual(expect.stringContaining("Your invoice"));
    expect(open).not.toContainEqual(expect.stringContaining("Weekly deals"));
  });

  it("reverting the change from the Change log restores the conditions, and intake keeps the wider set out again", async () => {
    const change = (await changesOf(rule.relPath))[0]!;
    await svc.post(`/memory/changes/${change.id}/revert`);

    expect((await ruleAt(rule.relPath))!.rule!.conditions).toEqual([{ field: "sender_domain", op: "ends_with", value: "shop.example" }]);
    await gmail.refresh();
    expect(await gmail.openTitles()).not.toContainEqual(expect.stringContaining("Your invoice"));
  });

  it("replaces its words, and reverting brings the old words back", async () => {
    const out = await svc.put<{ rule: RuleAuditEntry }>(rulePath(rule.id), { words: "Gmail: shop mail is noise" });

    expect(out.rule).toMatchObject({ id: rule.id, words: "Gmail: shop mail is noise", rule: { words: "Gmail: shop mail is noise" } });
    expect(brainFile(svc, rule.relPath)).toMatch(/^# Gmail: shop mail is noise$/m);
    const change = (await changesOf(rule.relPath))[0]!;
    expect(change).toMatchObject({ kind: "retitle", title: "Gmail: shop mail is noise", oldValue: "Gmail: anything from shop.example is noise", newValue: "Gmail: shop mail is noise", revert: { allowed: true } });

    await svc.post(`/memory/changes/${change.id}/revert`);
    expect((await ruleAt(rule.relPath))!.words).toBe("Gmail: anything from shop.example is noise");
    expect(brainFile(svc, rule.relPath)).toMatch(/^# Gmail: anything from shop.example is noise$/m);
  });

  it("refuses conditions that do not read, an empty change and a rule that does not exist, and leaves the note as it was", async () => {
    const before = brainFile(svc, rule.relPath);
    const bad = await svc.call("PUT", rulePath(rule.id), { conditions: "colour is `blue`" });
    expect(bad).toMatchObject({ status: 400, body: { error: { code: "invalid_request", message: expect.stringContaining("Gmail has no field") } } });
    expect(await svc.call("PUT", rulePath(rule.id), {})).toMatchObject({ status: 400 });
    expect(await svc.call("PUT", rulePath(rule.id), { words: "  " })).toMatchObject({ status: 400 });
    expect(await svc.call("PUT", rulePath("no-such-rule"), { words: "x" })).toMatchObject({ status: 404 });
    expect(brainFile(svc, rule.relPath)).toBe(before);
  });
});

describe("Removing a rule (DELETE /rules/:id)", () => {
  it("deletes the note through the Change log, lets future matches in, and reverting restores the rule", async () => {
    const rule = (await audit()).rules.find((r) => r.words === "Gmail: anything from shop.example is noise")!;
    events.length = 0;

    expect(await svc.call("DELETE", rulePath(rule.id!))).toMatchObject({ status: 200 });

    expect(existsSync(join(svc.dataDir, rule.relPath))).toBe(false);
    expect(await ruleAt(rule.relPath)).toBeUndefined();
    expect(events).toContain("rules.changed");
    const removed = (await changesOf(rule.relPath))[0]!;
    expect(removed).toMatchObject({ kind: "delete", title: "Gmail: anything from shop.example is noise", revert: { allowed: true } });
    await gmail.refresh();
    expect(await gmail.openTitles()).toEqual(expect.arrayContaining([expect.stringContaining("Your invoice"), expect.stringContaining("Weekly deals")]));

    await svc.post(`/memory/changes/${removed.id}/revert`);
    expect(await ruleAt(rule.relPath)).toMatchObject({ id: rule.id, rule: { kind: "noise", conditions: [{ field: "sender_domain", op: "ends_with", value: "shop.example" }] } });
    await gmail.refresh();
    const open = await gmail.openTitles();
    expect(open).not.toContainEqual(expect.stringContaining("Your invoice"));
    expect(open).not.toContainEqual(expect.stringContaining("Weekly deals"));
  });

  it("removes a note that cannot be read as a rule by its path, and refuses to edit it", async () => {
    mkdirSync(join(svc.dataDir, "memory/rules"), { recursive: true });
    writeFileSync(join(svc.dataDir, "memory/rules/broken.md"), ["---", "type: rule", "title: Broken", "---", "# Broken", "", "## Current State", "- **Rule** (2026-12-01): maybe", ""].join("\n"));
    await expect.poll(async () => (await ruleAt("memory/rules/broken.md"))?.warnings[0]?.code).toBe("unparseable");

    expect(await svc.call("PUT", rulePath("memory/rules/broken.md"), { words: "Fixed" })).toMatchObject({ status: 409, body: { error: { code: "rule_unreadable" } } });
    expect(await svc.call("DELETE", rulePath("memory/rules/broken.md"))).toMatchObject({ status: 200 });
    expect(await ruleAt("memory/rules/broken.md")).toBeUndefined();
  });
});
