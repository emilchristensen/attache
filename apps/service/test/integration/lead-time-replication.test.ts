import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ForYouNowAnswer, ForYouNowSettings } from "@attache/contracts";
import { brainFile } from "./harness.ts";
import { startMachines, type TestMachine, type TestWorld } from "./machines.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios, type ScenarioState } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";

// The calendar refresh starts a fake Claude Code process, and each Machine is a real service with its own git.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const MINUTE = 60_000;
const CHECK = 60_000;
const AFTER_WRITE = 30_000;
const LA = "America/Los_Angeles";
const LEAD_TIME_FILE = "preferences/meeting-prep-lead-time.json";

let world: TestWorld | null = null;
let fx: FixtureServer;
let scenario: ScenarioState;

beforeAll(async () => {
  fx = await startFixtureServer();
  scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  useFakeClaude(fx.url);
  process.env.ATTACHE_TEST_ENDPOINTS = "1";
  process.env.ATTACHE_FIXTURE_URL = fx.url;
});
afterEach(async () => {
  await world?.stop();
  world = null;
});
afterAll(async () => {
  await fx?.close();
  delete process.env.ATTACHE_TEST_ENDPOINTS;
  delete process.env.ATTACHE_FIXTURE_URL;
});

/** Two Machines sharing a Brain, both with Adaptive For you now on. */
async function twoMachines(): Promise<[TestMachine, TestMachine]> {
  world = await startMachines(["Mac", "PC"]);
  const [mac, pc] = world.machines as [TestMachine, TestMachine];
  for (const m of [mac, pc]) await m.put("/features", { changes: { "adaptive-for-you-now": true }, cascade: true });
  return [mac, pc];
}

/** Push what `from` changed and let `to` pick it up. */
async function replicate(from: TestMachine, to: TestMachine) {
  await from.clock.advance(AFTER_WRITE);
  await to.clock.advance(CHECK);
}

const leadTime = async (m: TestMachine) => ForYouNowSettings.parse(await m.get("/for-you-now/settings")).leadTime;
const setLeadTime = (m: TestMachine, minutes: number) => m.put("/for-you-now/lead-time", { minutes });

describe("the meeting prep lead time replicates", () => {
  it("reaches the other Machine and changes its For you now", async () => {
    const [mac, pc] = await twoMachines();
    const start = mac.clock.now().getTime() + 35 * MINUTE;
    scenario.gcal.events = [
      {
        id: "handover",
        summary: "Pilot handover",
        start: { dateTime: new Date(start).toISOString() },
        end: { dateTime: new Date(start + 30 * MINUTE).toISOString() },
        attendees: [{ email: "alex@example.com", self: true, responseStatus: "accepted" }, { email: "nora@client.example", displayName: "Nora Lind", responseStatus: "accepted" }],
      },
    ];
    await mac.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
    expect((await mac.post("/connections/gcal/configure", { method: "claude-ai", fields: {} })).test).toMatchObject({ ok: true });
    const { job } = await mac.post("/connections/gcal/refresh");
    expect((await mac.waitJob(job.id)).job.status).toBe("succeeded");
    await replicate(mac, pc);
    // Twenty minutes before the meeting on PC: inside 30 minutes, outside the default 15.
    await pc.clock.advance(start - 20 * MINUTE - pc.clock.now().getTime());
    const prepShown = async () => ForYouNowAnswer.parse(await pc.get(`/for-you-now?zone=${encodeURIComponent(LA)}`)).entries.some((e) => e.reason === "meeting-prep");
    expect(await prepShown()).toBe(false);

    await setLeadTime(mac, 30);
    await replicate(mac, pc);
    expect(await leadTime(pc)).toMatchObject({ minutes: 30, source: "set" });
    expect(await prepShown()).toBe(true);
  });

  it("keeps the later of two saves whole on both Machines", async () => {
    const [mac, pc] = await twoMachines();
    await setLeadTime(mac, 30);
    pc.clock.skip(MINUTE);
    await setLeadTime(pc, 45);
    await replicate(mac, pc);
    await replicate(pc, mac);
    await replicate(mac, pc);
    for (const m of [mac, pc]) {
      expect(await leadTime(m)).toMatchObject({ minutes: 45, source: "set" });
      expect(JSON.parse(brainFile(m, LEAD_TIME_FILE))).toMatchObject({ minutes: 45, machine: pc.app.machine.get().id });
    }
  });

  it("keeps a newer save over a Reset made on another Machine before Replication", async () => {
    const [mac, pc] = await twoMachines();
    await setLeadTime(mac, 30);
    await replicate(mac, pc);
    expect(await leadTime(pc)).toMatchObject({ minutes: 30 });

    await mac.call("DELETE", "/for-you-now/lead-time");
    pc.clock.skip(MINUTE);
    await setLeadTime(pc, 50);
    await replicate(mac, pc);
    await replicate(pc, mac);
    await replicate(mac, pc);
    for (const m of [mac, pc]) expect(await leadTime(m)).toMatchObject({ minutes: 50, source: "set" });
  });

  it("brings a Reset to the other Machine when nothing raced it", async () => {
    const [mac, pc] = await twoMachines();
    await setLeadTime(mac, 30);
    await replicate(mac, pc);
    await pc.call("DELETE", "/for-you-now/lead-time");
    await replicate(pc, mac);
    expect(await leadTime(mac)).toEqual({ minutes: 15, source: "default", updatedAt: null });
    expect(existsSync(join(mac.dataDir, LEAD_TIME_FILE))).toBe(false);
  });
});
