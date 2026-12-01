import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ForYouNowAnswer, ForYouNowSettings, type AttentionItemView } from "@attache/contracts";
import { brainFile, startTestService, type TestService } from "./harness.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";

// The calendar refresh starts a fake Claude Code process, which is slow while other suites share the machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const MINUTE = 60_000;
const START = Date.parse("2026-11-18T08:00:00.000Z");
/** Two hours after START: far enough that no lead time this test sets has begun yet. */
const MEETING_START = Date.parse("2026-11-18T10:00:00.000Z");
const LA = "America/Los_Angeles";
const LEAD_TIME_FILE = "preferences/meeting-prep-lead-time.json";
const clock = new ManualClock(START);

let svc: TestService;
let fx: FixtureServer;

beforeAll(async () => {
  fx = await startFixtureServer();
  const scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  scenario.gcal.events = [
    {
      id: "handover",
      summary: "Pilot handover",
      start: { dateTime: "2026-11-18T10:00:00Z" },
      end: { dateTime: "2026-11-18T10:30:00Z" },
      attendees: [{ email: "alex@example.com", self: true, responseStatus: "accepted" }, { email: "nora@client.example", displayName: "Nora Lind", responseStatus: "accepted" }],
    },
  ];
  useFakeClaude(fx.url);
  process.env.ATTACHE_TEST_ENDPOINTS = "1";
  process.env.ATTACHE_FIXTURE_URL = fx.url;
  svc = await startTestService({ clock, features: { "adaptive-for-you-now": true } });
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  expect((await svc.post("/connections/gcal/configure", { method: "claude-ai", fields: {} })).test).toMatchObject({ ok: true });
  const { job } = await svc.post("/connections/gcal/refresh");
  expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
  // Twenty minutes before the meeting: inside a 30-minute lead time, outside the default 15.
  await clock.advance(MEETING_START - 20 * MINUTE - clock.now().getTime());
});
afterAll(async () => {
  await svc?.stop();
  await fx?.close();
  delete process.env.ATTACHE_TEST_ENDPOINTS;
  delete process.env.ATTACHE_FIXTURE_URL;
});

const answer = async () => ForYouNowAnswer.parse(await svc.get(`/for-you-now?zone=${encodeURIComponent(LA)}`));

async function meetingPrepShown(): Promise<boolean> {
  return (await answer()).entries.some((e) => e.reason === "meeting-prep");
}

async function leadTime(): Promise<ForYouNowSettings["leadTime"]> {
  return ForYouNowSettings.parse(await svc.get("/for-you-now/settings")).leadTime;
}

describe("the meeting prep lead time", () => {
  it("is the default 15 minutes until the owner sets one", async () => {
    expect(await leadTime()).toEqual({ minutes: 15, source: "default", updatedAt: null });
    expect(await meetingPrepShown()).toBe(false);
  });

  it("brings meeting prep into For you now at a lead time the owner sets, and back to the default after Reset", async () => {
    const set = await svc.put("/for-you-now/lead-time", { minutes: 30 });
    expect(ForYouNowSettings.parse(set).leadTime).toEqual({ minutes: 30, source: "set", updatedAt: clock.now().toISOString() });
    expect(await leadTime()).toMatchObject({ minutes: 30, source: "set" });
    expect(await meetingPrepShown()).toBe(true);
    // The answer says the lead time it used, so a Dashboard's clock reads the boundaries the list was drawn at.
    expect((await answer()).meetingPrepLeadMs).toBe(30 * MINUTE);
    expect(JSON.parse(brainFile(svc, LEAD_TIME_FILE))).toEqual({ minutes: 30, source: "set", updatedAt: clock.now().toISOString(), machine: svc.app.machine.get().id });
    // One line of JSON, so a change both Machines made conflicts whole.
    expect(brainFile(svc, LEAD_TIME_FILE).split("\n")).toHaveLength(2);

    const reset = await svc.call("DELETE", "/for-you-now/lead-time");
    expect(reset.status).toBe(200);
    expect(ForYouNowSettings.parse(reset.body).leadTime).toEqual({ minutes: 15, source: "default", updatedAt: null });
    expect(existsSync(join(svc.dataDir, LEAD_TIME_FILE))).toBe(false);
    expect(await meetingPrepShown()).toBe(false);
    expect((await answer()).meetingPrepLeadMs).toBe(15 * MINUTE);
  });

  it("refuses minutes outside 5 to 120 or not whole", async () => {
    for (const minutes of [4, 121, 12.5, "30", null]) {
      const r = await svc.call("PUT", "/for-you-now/lead-time", { minutes });
      expect(r.status, `minutes: ${minutes}`).toBe(400);
      expect(r.body.error.code).toBe("invalid_request");
    }
    expect(await leadTime()).toMatchObject({ source: "default" });
    for (const minutes of [5, 120]) expect(ForYouNowSettings.parse(await svc.put("/for-you-now/lead-time", { minutes })).leadTime.minutes).toBe(minutes);
    await svc.call("DELETE", "/for-you-now/lead-time");
  });

  it("is not the Brain: no change-log row, nothing in Recent saves, never found by search", async () => {
    const before = { recent: await svc.get("/memory/recent-changes"), changes: await svc.get("/memory/changes") };
    await svc.put("/for-you-now/lead-time", { minutes: 45 });
    await clock.advance(30_000);
    expect(await svc.get("/memory/recent-changes")).toEqual(before.recent);
    expect(await svc.get("/memory/changes")).toEqual(before.changes);
    for (const q of ["minutes", "meeting-prep-lead-time", "set"]) {
      const { hits } = await svc.get<{ hits: Array<{ relPath: string }> }>(`/memory/search?q=${encodeURIComponent(q)}`);
      expect(hits.filter((h) => h.relPath.startsWith("preferences/"))).toEqual([]);
    }
    await svc.call("DELETE", "/for-you-now/lead-time");
  });

  it("tells open Dashboards with for-you-now.changed on every change", async () => {
    const events: string[] = [];
    const listen = (e: { type: string }) => events.push(e.type);
    svc.app.bus.on("event", listen);
    await svc.put("/for-you-now/lead-time", { minutes: 20 });
    await svc.call("DELETE", "/for-you-now/lead-time");
    svc.app.bus.off("event", listen);
    expect(events.filter((t) => t === "for-you-now.changed")).toHaveLength(2);
  });

  it("stays untouched while Adaptive For you now is off, and applies again when it is turned back on", async () => {
    await svc.put("/for-you-now/lead-time", { minutes: 30 });
    const saved = brainFile(svc, LEAD_TIME_FILE);
    await svc.put("/features", { changes: { "adaptive-for-you-now": false } });
    for (const [method, path, body] of [
      ["GET", "/for-you-now/settings"],
      ["PUT", "/for-you-now/lead-time", { minutes: 40 }],
      ["DELETE", "/for-you-now/lead-time"],
    ] as const) {
      const r = await svc.call(method, path, body);
      expect(r.status, `${method} ${path}`).toBe(409);
      expect(r.body.error).toMatchObject({ code: "feature_disabled", details: { feature: "adaptive-for-you-now" } });
    }
    expect(brainFile(svc, LEAD_TIME_FILE)).toBe(saved);
    await svc.put("/features", { changes: { "adaptive-for-you-now": true } });
    expect(await leadTime()).toMatchObject({ minutes: 30, source: "set" });
    expect(await meetingPrepShown()).toBe(true);
    await svc.call("DELETE", "/for-you-now/lead-time");
  });

  it("keeps the Inbox item itself untouched", async () => {
    const { items } = await svc.get<{ items: AttentionItemView[] }>("/attention?state=open");
    const prep = items.find((i) => i.key === "gcal:handover");
    expect(prep).toMatchObject({ state: "open", meeting: { start: new Date(MEETING_START).toISOString() } });
  });
});

describe("the meeting prep lead time before setup", () => {
  it("needs a data folder to be set or reset, and then changes nothing on this Machine", async () => {
    const early = await startTestService({ setup: false });
    try {
      await early.put("/features", { changes: { "adaptive-for-you-now": true }, cascade: true });
      for (const [method, body] of [["PUT", { minutes: 30 }], ["DELETE", undefined]] as const) {
        const r = await early.call(method, "/for-you-now/lead-time", body);
        expect(r, method).toMatchObject({ status: 409, body: { error: { code: "needs_data_folder" } } });
      }
      expect(ForYouNowSettings.parse(await early.get("/for-you-now/settings")).leadTime).toEqual({ minutes: 15, source: "default", updatedAt: null });
    } finally {
      await early.stop();
    }
  });
});
