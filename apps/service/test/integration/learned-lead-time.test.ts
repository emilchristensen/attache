/**
 * Learning the meeting prep lead time, through the HTTP API: decisions made through `/attention/:id/decision` build
 * this Machine's history, `GET /for-you-now/settings` shows the learned lead time waiting for review, and Use it and
 * Reject decide it. Each test starts its own service on a hand-moved clock, with one day of meetings on the calendar.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ForYouNowAnswer, ForYouNowSettings, type AttentionItemView } from "@attache/contracts";
import { brainFile, startTestService, type TestService } from "./harness.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios, type ScenarioState } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";

// The calendar refresh starts a fake Claude Code process, slow while other suites share the machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Monday morning: every meeting below starts later today, so one calendar refresh raises all their prep. */
const START = Date.parse("2026-11-23T07:00:00.000Z");
const LEAD_TIME_FILE = "preferences/meeting-prep-lead-time.json";
/** Nine meetings with someone else, on the hour from 09:00 UTC, a quarter of an hour each. */
const MEETINGS = Array.from({ length: 9 }, (_, i) => ({ id: `m${i + 1}`, start: START + (i + 2) * HOUR }));

let fx: FixtureServer;
let scenario: ScenarioState;
let svc: TestService | null = null;
let clock: ManualClock;

beforeAll(async () => {
  fx = await startFixtureServer();
  scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  scenario.gcal.events = MEETINGS.map((m) => ({
    id: m.id,
    summary: `Check-in ${m.id}`,
    start: { dateTime: new Date(m.start).toISOString() },
    end: { dateTime: new Date(m.start + 15 * MINUTE).toISOString() },
    attendees: [{ email: "alex@example.com", self: true, responseStatus: "accepted" }, { email: "nora@client.example", displayName: "Nora Lind", responseStatus: "accepted" }],
  }));
  useFakeClaude(fx.url);
  process.env.ATTACHE_TEST_ENDPOINTS = "1";
  process.env.ATTACHE_FIXTURE_URL = fx.url;
});
afterEach(async () => {
  await svc?.stop();
  svc = null;
});
afterAll(async () => {
  await fx?.close();
  delete process.env.ATTACHE_TEST_ENDPOINTS;
  delete process.env.ATTACHE_FIXTURE_URL;
});

/** A service with Adaptive For you now on and today's meetings in its Inbox. */
async function start(): Promise<TestService> {
  clock = new ManualClock(START);
  svc = await startTestService({ clock, features: { "adaptive-for-you-now": true } });
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  expect((await svc.post("/connections/gcal/configure", { method: "claude-ai", fields: {} })).test).toMatchObject({ ok: true });
  const { job } = await svc.post("/connections/gcal/refresh");
  expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
  return svc;
}

const settings = async () => ForYouNowSettings.parse(await svc!.get("/for-you-now/settings"));
const learned = async () => (await settings()).learned;

/** Open prep for meeting `n` (1-based) `lead` minutes before it starts, from the Inbox. */
async function openPrep(n: number, lead: number) {
  const meeting = MEETINGS[n - 1]!;
  await clock.advance(meeting.start - lead * MINUTE - clock.now().getTime());
  const { items } = await svc!.get<{ items: AttentionItemView[] }>("/attention?state=open");
  const item = items.find((i) => i.key === `gcal:${meeting.id}`)!;
  expect(item.kind).toBe("meeting_prep");
  expect((await svc!.call("POST", `/attention/${item.id}/decision`, { decision: "start" })).status).toBe(200);
}

/** Open prep for meetings `from`, `from + 1`, … each the matching number of minutes before it starts. */
async function openPreps(from: number, leads: number[]) {
  for (const [i, lead] of leads.entries()) await openPrep(from + i, lead);
}

/** Ten minutes before meeting `n` its prep is in For you now (15 minutes); the owner snoozes it from there. */
async function snoozeInForYouNow(n: number) {
  await clock.advance(MEETINGS[n - 1]!.start - 10 * MINUTE - clock.now().getTime());
  const { items } = await svc!.get<{ items: AttentionItemView[] }>("/attention?state=open");
  const prep = items.find((i) => i.key === `gcal:m${n}`)!;
  const until = new Date(clock.now().getTime() + 5 * MINUTE).toISOString();
  expect((await svc!.call("POST", `/attention/${prep.id}/decision`, { decision: "snooze", until })).status).toBe(200);
}

/** Whether For you now shows meeting prep now. */
const prepInForYouNow = async () => ForYouNowAnswer.parse(await svc!.get("/for-you-now?zone=UTC")).entries.some((e) => e.reason === "meeting-prep");

describe("learning the meeting prep lead time", () => {
  it("offers nothing after two consistent early opens, and the median with its evidence after the third", async () => {
    await start();
    await openPreps(1, [28, 31]);
    expect(await learned()).toBeNull();
    await openPrep(3, 30);
    const offer = await learned();
    expect(offer).toMatchObject({ minutes: 30, offeredAt: clock.now().toISOString() });
    expect(offer!.evidence).toEqual(
      [28, 31, 30].map((lead, i) => ({ meetingStart: new Date(MEETINGS[i]!.start).toISOString(), openedAt: new Date(MEETINGS[i]!.start - lead * MINUTE).toISOString(), leadMinutes: lead })),
    );
    // Nothing changes until the owner decides: the lead time in force is still the default.
    expect((await settings()).leadTime).toEqual({ minutes: 15, source: "default", updatedAt: null });
  });

  it("offers nothing for scattered opens", async () => {
    await start();
    await openPreps(1, [20, 30, 45]);
    expect(await learned()).toBeNull();
  });

  it("leaves the Decision count as it is while an offer waits", async () => {
    await start();
    await openPreps(1, [30, 30, 30]);
    const waiting = await learned();
    expect(waiting).not.toBeNull();
    const withOffer = await svc!.get("/decision-count");
    await svc!.post(`/for-you-now/learned/${waiting!.id}/reject`);
    expect(await learned()).toBeNull();
    expect(await svc!.get("/decision-count")).toEqual(withOffer);
  });

  it("Use it makes the learned value the lead time in force, until Reset returns to 15 minutes", async () => {
    await start();
    await openPreps(1, [28, 31, 30]);
    const offer = (await learned())!;
    const used = ForYouNowSettings.parse(await svc!.post(`/for-you-now/learned/${offer.id}/use`));
    expect(used.learned).toBeNull();
    expect(used.leadTime).toEqual({ minutes: 30, source: "learned", updatedAt: clock.now().toISOString(), learnedFrom: offer.evidence });
    expect(JSON.parse(brainFile(svc!, LEAD_TIME_FILE))).toMatchObject({ minutes: 30, source: "learned", learnedFrom: offer.evidence });

    // Twenty-five minutes before the fourth meeting: inside the learned 30, outside the default 15.
    await clock.advance(MEETINGS[3]!.start - 25 * MINUTE - clock.now().getTime());
    expect(await prepInForYouNow()).toBe(true);
    // A second click on the same offer, from another Dashboard, is told it is gone.
    expect((await svc!.call("POST", `/for-you-now/learned/${offer.id}/use`)).status).toBe(404);

    const reset = ForYouNowSettings.parse((await svc!.call("DELETE", "/for-you-now/lead-time")).body);
    expect(reset.leadTime).toEqual({ minutes: 15, source: "default", updatedAt: null });
    expect(await prepInForYouNow()).toBe(false);
  });

  it("Reject keeps the lead time and offers the same value again only after three newer opens", async () => {
    await start();
    await openPreps(1, [30, 30, 30]);
    const rejected = ForYouNowSettings.parse(await svc!.post(`/for-you-now/learned/${(await learned())!.id}/reject`));
    expect(rejected).toMatchObject({ leadTime: { minutes: 15, source: "default" }, learned: null });
    await openPreps(4, [30, 30]);
    expect(await learned()).toBeNull();
    await openPrep(6, 30);
    expect(await learned()).toMatchObject({ minutes: 30 });
    expect((await settings()).leadTime.minutes).toBe(15);
  });

  it("offers nothing while the lead time is set by hand", async () => {
    await start();
    await svc!.put("/for-you-now/lead-time", { minutes: 20 });
    await openPreps(1, [40, 40, 40]);
    expect(await learned()).toBeNull();
  });

  it("does not offer an earlier lead time after meeting prep was snoozed out of For you now", async () => {
    await start();
    await openPreps(1, [30, 30]);
    await snoozeInForYouNow(3);
    await openPreps(4, [30]);
    expect(await learned()).toBeNull();
  });

  it("withdraws a waiting earlier lead time once meeting prep is snoozed out of For you now", async () => {
    await start();
    await openPreps(1, [30, 30, 30]);
    expect(await learned()).toMatchObject({ minutes: 30 });
    await snoozeInForYouNow(4);
    expect(await learned()).toBeNull();
  });

  it("keeps a waiting offer whose evidence only aged out of the seven days", async () => {
    await start();
    await openPreps(1, [30, 30, 30]);
    const offer = await learned();
    clock.skip(8 * 24 * HOUR);
    // Housekeeping runs the rule again: too few meetings now, which contradicts nothing.
    await clock.advance(MINUTE);
    expect(await learned()).toEqual(offer);
  });

  it("Clear history removes a waiting offer and keeps an approved lead time", async () => {
    await start();
    await openPreps(1, [30, 30, 30]);
    await svc!.post(`/for-you-now/learned/${(await learned())!.id}/use`);
    // A new habit after the history is cleared: prep opened close to the start.
    await svc!.call("DELETE", "/for-you-now/interactions");
    await openPreps(4, [10, 10, 10]);
    expect(await learned()).toMatchObject({ minutes: 10 });
    await svc!.call("DELETE", "/for-you-now/interactions");
    expect(await settings()).toMatchObject({ leadTime: { minutes: 30, source: "learned" }, learned: null });
  });

  it("offers nothing with Learn my timing off, and withdraws a waiting offer when it is switched off", async () => {
    await start();
    await openPreps(1, [30, 30, 30]);
    expect(await learned()).not.toBeNull();
    expect(ForYouNowSettings.parse(await svc!.put("/for-you-now/learning", { on: false })).learned).toBeNull();
    await openPreps(4, [40, 40, 40]);
    expect(await learned()).toBeNull();
  });

  it("withdraws a waiting offer as soon as Adaptive For you now is turned off, and decides afresh when it is on again", async () => {
    await start();
    await openPreps(1, [30, 30, 30]);
    const offer = await learned();
    const feature = (on: boolean) => svc!.put("/features", { changes: { "adaptive-for-you-now": on } });
    await feature(false);
    await feature(true);
    // Not the old offer brought back: the rule ran again and made a new one.
    const again = await learned();
    expect(again).toMatchObject({ minutes: 30, offeredAt: clock.now().toISOString() });
    expect(again!.id).not.toBe(offer!.id);

    // Off while the evidence ages: on again, there is nothing to offer, before any housekeeping runs.
    await feature(false);
    clock.skip(8 * 24 * HOUR);
    await feature(true);
    expect(await learned()).toBeNull();
  });

  it("answers 409 for Use it and Reject while Adaptive For you now is off, and 404 for an offer that is not waiting", async () => {
    await start();
    expect((await svc!.call("POST", "/for-you-now/learned/nope/reject")).status).toBe(404);
    await svc!.put("/features", { changes: { "adaptive-for-you-now": false } });
    for (const action of ["use", "reject"]) {
      const r = await svc!.call("POST", `/for-you-now/learned/nope/${action}`);
      expect(r).toMatchObject({ status: 409, body: { error: { code: "feature_disabled" } } });
    }
  });
});
