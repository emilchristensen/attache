import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { curateForYouNow, forYouNowAnswer, ForYouNowAnswer, type AttentionItemView, type BriefingsResponse } from "@attache/contracts";
import { startTestService, type TestService } from "./harness.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";

// Each briefing refreshes the calendar through a fake Claude Code process, which is slow while other suites share the
// machine (as in meeting-prep-window.test.ts).
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const LA = "America/Los_Angeles";
/** UTC+14: past the date line, so its day starts before anyone else's. */
const KIRITIMATI = "Pacific/Kiritimati";
/** Tuesday evening in UTC: Tuesday noon in Los Angeles, Wednesday morning in Kiritimati. */
const START = Date.parse("2026-11-17T20:00:00.000Z");
/** Wednesday 11:00 UTC: Wednesday 03:00 in Los Angeles, already Thursday 01:00 in Kiritimati. */
const LATER = Date.parse("2026-11-18T11:00:00.000Z");
const clock = new ManualClock(START);

const WEDNESDAY_TASKS = ["Book the venue", "Send the agenda", "Print badges", "Order lunch", "Brief the host", "Test the projector"];
const THURSDAY_TASK = "Send invites";

let svc: TestService;
let off: TestService;
let fx: FixtureServer;

beforeAll(async () => {
  fx = await startFixtureServer();
  const scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  scenario.gcal.events = [
    {
      id: "handover",
      summary: "Pilot handover",
      start: { dateTime: "2026-11-18T11:10:00Z" },
      end: { dateTime: "2026-11-18T11:40:00Z" },
      attendees: [{ email: "alex@example.com", self: true, responseStatus: "accepted" }, { email: "nora@client.example", displayName: "Nora Lind", responseStatus: "accepted" }],
    },
  ];
  useFakeClaude(fx.url);
  process.env.ATTACHE_TEST_ENDPOINTS = "1";
  process.env.ATTACHE_FIXTURE_URL = fx.url;
  svc = await startTestService({ clock, features: { "adaptive-for-you-now": true } });
  off = await startTestService();
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  expect((await svc.post("/connections/gcal/configure", { method: "claude-ai", fields: {} })).test).toMatchObject({ ok: true });
  mkdirSync(join(svc.dataDir, "memory/projects"), { recursive: true });
  const tasks = [...WEDNESDAY_TASKS.map((t) => `- [ ] ${t} 📅 2026-11-18`), `- [ ] ${THURSDAY_TASK} 📅 2026-11-19`];
  writeFileSync(join(svc.dataDir, "memory/projects/launch.md"), `# Launch\n\n${tasks.join("\n")}\n`);
});
afterAll(async () => {
  await svc?.stop();
  await off?.stop();
  await fx?.close();
  delete process.env.ATTACHE_TEST_ENDPOINTS;
  delete process.env.ATTACHE_FIXTURE_URL;
});

/** A briefing reads every source first, so it is how this test brings the Inbox up to date. */
async function briefing(kind: "manual" | "daily"): Promise<void> {
  const { job } = await svc.post("/briefings", { kind });
  expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
}

/** The route's answer, checked against the contract it promises. */
async function forYouNow(zone: string): Promise<ForYouNowAnswer> {
  return ForYouNowAnswer.parse(await svc.get(`/for-you-now?zone=${encodeURIComponent(zone)}`));
}

/** What the shared rules give for what the Dashboard reads: the open Inbox, the latest Daily Briefing and the time. */
async function rulesFor(zone: string): Promise<ForYouNowAnswer> {
  const { items } = await svc.get<{ items: AttentionItemView[] }>("/attention?state=open&limit=200");
  const { daily } = await svc.get<BriefingsResponse>("/briefings");
  return forYouNowAnswer(curateForYouNow({ items, briefing: daily, now: clock.now().getTime(), timeZone: zone }));
}

const titleOf = async (id: string) => ((await svc.get<{ items: AttentionItemView[] }>("/attention?state=open")).items.find((i) => i.id === id)?.title ?? "");

describe("GET /for-you-now", () => {
  it("answers the quiet line, with the next meeting prep, when no reason applies", async () => {
    await briefing("manual");
    const answer = await forYouNow(LA);
    expect(answer).toEqual({ entries: [], moreInInbox: 0, quiet: "Nothing right now. Next: prep for Pilot handover tomorrow at 03:10", meetingPrepLeadMs: 15 * 60_000 });
    expect(answer).toEqual(await rulesFor(LA));
  });

  it("answers #88's entries, order, reason words and N more for the service's own Inbox, Daily Briefing and clock", async () => {
    await clock.advance(LATER - clock.now().getTime());
    await briefing("daily");
    const answer = await forYouNow(LA);
    expect(answer.entries.map((e) => [e.reason, e.reasonText])).toEqual([
      ["meeting-prep", "Starts in 10 min, prep not read"],
      ["due-today", "Due today"],
      ["due-today", "Due today"],
      ["due-today", "Due today"],
      ["due-today", "Due today"],
    ]);
    expect(answer.moreInInbox).toBe(2);
    expect(answer.quiet).toBeNull();
    expect(answer.entries[0]!.endsAt).toBe("2026-11-18T11:40:00.000Z");
    expect(answer.entries.every((e) => /^[0-9a-f]{32}$/.test(e.occurrenceId))).toBe(true);
    expect(answer).toEqual(await rulesFor(LA));
  });

  it("works out due today in the zone it is asked for", async () => {
    const dueToday = async (zone: string) => Promise.all((await forYouNow(zone)).entries.filter((e) => e.reason === "due-today").map((e) => titleOf(e.itemId)));
    // Already Thursday in Kiritimati: only Thursday's task is due today there.
    expect(await dueToday(KIRITIMATI)).toEqual([expect.stringContaining(THURSDAY_TASK)]);
    // Still Wednesday in Los Angeles: Wednesday's tasks are, Thursday's is not.
    const inLa = await dueToday(LA);
    expect(inLa.some((t) => t.includes(THURSDAY_TASK))).toBe(false);
    expect(inLa.every((t) => WEDNESDAY_TASKS.some((task) => t.includes(task)))).toBe(true);
    expect(await forYouNow(KIRITIMATI)).toEqual(await rulesFor(KIRITIMATI));
  });

  it("refuses a missing or unknown zone with invalid_zone", async () => {
    for (const path of ["/for-you-now", "/for-you-now?zone=", "/for-you-now?zone=Nowhere%2FLand"]) {
      const r = await svc.call("GET", path);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("invalid_zone");
    }
  });

  it("answers feature_disabled while Adaptive For you now is off", async () => {
    const r = await off.call("GET", `/for-you-now?zone=${encodeURIComponent(LA)}`);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: "feature_disabled", details: { feature: "adaptive-for-you-now" } });
  });
});
