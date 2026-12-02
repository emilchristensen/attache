import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ForYouNowAnswer, headsUpOccurrenceId, type AttentionItemView, type ForYouNowSettings, type InteractionHistoryView } from "@attache/contracts";
import { startTestService, type TestService } from "./harness.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installScenarios } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";
import { ManualClock } from "../fixtures/manual-clock.ts";

// Each refresh and briefing starts a fake Claude Code process, which is slow while other suites share the machine
// (as in meeting-prep-window.test.ts).
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const UTC = "UTC";
/** Wednesday morning, the service's clock: the calendar Connection, the Inbox and housekeeping all read it. */
const START = Date.parse("2026-11-18T08:00:00.000Z");
const clock = new ManualClock(START);
const at = (iso: string) => Date.parse(iso);

const meeting = (id: string, summary: string, start: string, end: string, organizer?: string) => ({
  id,
  summary,
  start: { dateTime: start },
  end: { dateTime: end },
  ...(organizer ? { organizer: { email: organizer } } : {}),
  attendees: [{ email: "alex@example.com", self: true, responseStatus: "accepted" }, { email: "nora@client.example", displayName: "Nora Lind", responseStatus: "accepted" }],
});

let svc: TestService;
let off: TestService;
let fx: FixtureServer;

beforeAll(async () => {
  fx = await startFixtureServer();
  const scenario = installScenarios(fx, { selfEmail: "alex@example.com" }).state;
  scenario.gcal.events = [
    meeting("handover", "Pilot handover", "2026-11-18T10:00:00Z", "2026-11-18T10:30:00Z"),
    meeting("standup", "Team standup", "2026-11-18T11:00:00Z", "2026-11-18T11:15:00Z"),
    meeting("review", "Design review", "2026-11-18T13:00:00Z", "2026-11-18T13:30:00Z"),
    meeting("retro", "Sprint retro", "2026-11-18T15:00:00Z", "2026-11-18T15:30:00Z"),
    // Organised by people outside the team: Not for me offers "This organiser" on their prep.
    meeting("demo", "Vendor demo", "2026-11-18T16:00:00Z", "2026-11-18T16:30:00Z", "sales@vendor.example"),
    meeting("webinar", "Partner webinar", "2026-11-18T17:00:00Z", "2026-11-18T17:30:00Z", "events@partner.example"),
  ];
  useFakeClaude(fx.url);
  process.env.ATTACHE_TEST_ENDPOINTS = "1";
  process.env.ATTACHE_FIXTURE_URL = fx.url;
  svc = await startTestService({ clock, features: { "adaptive-for-you-now": true } });
  off = await startTestService();
  await svc.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
  expect((await svc.post("/connections/gcal/configure", { method: "claude-ai", fields: {} })).test).toMatchObject({ ok: true });
  mkdirSync(join(svc.dataDir, "memory/projects"), { recursive: true });
  writeFileSync(join(svc.dataDir, "memory/projects/launch.md"), "# Launch\n\n- [ ] Send the agenda 📅 2026-11-18\n- [ ] Book the venue 📅 2026-11-18\n- [ ] Print the handouts 📅 2026-11-18\n");
  // A briefing reads every source, the calendar and the data folder's tasks included.
  const { job } = await svc.post("/briefings", { kind: "manual" });
  expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
});
afterAll(async () => {
  await svc?.stop();
  await off?.stop();
  await fx?.close();
  delete process.env.ATTACHE_TEST_ENDPOINTS;
  delete process.env.ATTACHE_FIXTURE_URL;
});

/** Move the service's clock to `iso`, running its housekeeping on the way. */
const moveTo = (iso: string) => clock.advance(at(iso) - clock.now().getTime());

async function items(states = "open,dismissed,snoozed,resolved"): Promise<AttentionItemView[]> {
  return (await svc.get<{ items: AttentionItemView[] }>(`/attention?state=${states}`)).items;
}
const itemByKey = async (key: string) => (await items()).find((i) => i.key === key)!;
const itemByTitle = async (title: string) => (await items()).find((i) => i.title.includes(title))!;

/** The service's For you now in UTC, with each entry's item key, as the Dashboard has it. */
async function forYouNow() {
  const answer = ForYouNowAnswer.parse(await svc.get(`/for-you-now?zone=${UTC}`));
  const all = await items("open");
  return answer.entries.map((e) => ({ ...e, itemKey: all.find((i) => i.id === e.itemId)!.key }));
}
type Entry = Awaited<ReturnType<typeof forYouNow>>[number];

/** The Dashboard telling the service it showed these entries. */
async function shown(entries: readonly Entry[]) {
  const events = entries.map((e) => ({ occurrenceId: e.occurrenceId, itemKey: e.itemKey, reason: e.reason, event: "shown", at: clock.now().toISOString(), endsAt: e.endsAt }));
  return svc.call("POST", "/for-you-now/interactions", { events });
}

async function decide(item: AttentionItemView, decision: string) {
  // Snooze needs a time; an hour from now does.
  const until = decision === "snooze" ? { until: new Date(clock.now().getTime() + 60 * MINUTE).toISOString() } : {};
  const r = await svc.call("POST", `/attention/${item.id}/decision`, { decision, ...until });
  expect(r.status).toBe(200);
  return r.body as AttentionItemView;
}

/** This Machine's interaction history, as the service answers it. */
const history = async () => (await svc.get<InteractionHistoryView>("/for-you-now/interactions")).events;
const eventsOf = async (occurrenceId: string) => (await history()).filter((e) => e.occurrenceId === occurrenceId).map((e) => e.event);

/** Every file in the data folder outside git, with its content: what a privacy control must leave as it is. */
function brain(root: string): Record<string, string> {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (name === ".git") return [];
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  return Object.fromEntries(walk(root).map((p) => [relative(root, p), readFileSync(p, "utf8")]));
}

describe("interaction history from decisions", () => {
  it("records a decision on a For you now entry against the entry's occurrence", async () => {
    await moveTo("2026-11-18T09:50:00.000Z");
    const prep = (await forYouNow()).find((e) => e.itemKey === "gcal:handover")!;
    expect(prep.reason).toBe("meeting-prep");
    const r = await shown([prep]);
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ stored: 1 });

    await decide(await itemByKey("gcal:handover"), "start");
    expect((await history()).filter((e) => e.occurrenceId === prep.occurrenceId)).toEqual([
      expect.objectContaining({ event: "shown", itemKey: "gcal:handover", reason: "meeting-prep", at: "2026-11-18T09:50:00.000Z", endsAt: "2026-11-18T10:30:00.000Z" }),
      expect.objectContaining({ event: "started", itemKey: "gcal:handover", reason: "meeting-prep", at: "2026-11-18T09:50:00.000Z", about: "2026-11-18T10:00:00.000Z", inForYouNow: true }),
    ]);
  });

  it("marks an occurrence shown and left to end as expired, and leaves a decided one alone", async () => {
    await moveTo("2026-11-18T10:50:00.000Z");
    const standup = (await forYouNow()).find((e) => e.itemKey === "gcal:standup")!;
    await shown([standup]);

    await moveTo("2026-11-18T11:16:00.000Z");
    expect((await history()).filter((e) => e.occurrenceId === standup.occurrenceId).map((e) => [e.event, e.at])).toEqual([
      ["shown", "2026-11-18T10:50:00.000Z"],
      ["expired", "2026-11-18T11:15:00.000Z"],
    ]);
    const handover = headsUpOccurrenceId({ itemKey: "gcal:handover", reason: "meeting-prep", about: "2026-11-18T10:00:00.000Z" });
    expect(await eventsOf(handover)).toEqual(["shown", "started"]);

    // Housekeeping runs again and again; the occurrence passes once.
    await moveTo("2026-11-18T11:20:00.000Z");
    expect(await eventsOf(standup.occurrenceId)).toEqual(["shown", "expired"]);
  });

  it("records an early Open prep from the Inbox as started against the meeting, though For you now never showed it", async () => {
    await moveTo("2026-11-18T12:30:00.000Z");
    expect((await forYouNow()).some((e) => e.itemKey === "gcal:review")).toBe(false);
    await decide(await itemByKey("gcal:review"), "start");
    const review = headsUpOccurrenceId({ itemKey: "gcal:review", reason: "meeting-prep", about: "2026-11-18T13:00:00.000Z" });
    expect((await history()).filter((e) => e.occurrenceId === review)).toEqual([
      expect.objectContaining({ event: "started", reason: "meeting-prep", at: "2026-11-18T12:30:00.000Z", about: "2026-11-18T13:00:00.000Z", endsAt: "2026-11-18T13:30:00.000Z", inForYouNow: false }),
    ]);
  });

  it("does not count snoozing prep already read as snoozed out of For you now, though its meeting is in the window", async () => {
    // The review's prep was read at 12:30, so For you now leaves it out once its lead time begins at 12:45.
    await moveTo("2026-11-18T12:50:00.000Z");
    expect((await forYouNow()).some((e) => e.itemKey === "gcal:review")).toBe(false);
    await decide(await itemByKey("gcal:review"), "snooze");
    const review = headsUpOccurrenceId({ itemKey: "gcal:review", reason: "meeting-prep", about: "2026-11-18T13:00:00.000Z" });
    expect((await history()).filter((e) => e.occurrenceId === review).map((e) => [e.event, e.inForYouNow])).toEqual([
      ["started", false],
      ["snoozed", false],
    ]);
  });

  it("records a decision made in the Inbox on an item For you now shows, against its current occurrence", async () => {
    const task = await itemByTitle("Send the agenda");
    const agenda = (await forYouNow()).find((e) => e.itemId === task.id)!;
    expect(agenda.reason).toBe("due-today");
    await shown([agenda]);
    await decide(task, "done");
    expect((await history()).filter((e) => e.occurrenceId === agenda.occurrenceId).map((e) => [e.event, e.reason, e.inForYouNow])).toEqual([
      ["shown", "due-today", null],
      ["done", "due-today", true],
    ]);
  });

  it("records nothing for a decision on an item with no current occurrence, or for reopen", async () => {
    const before = (await history()).length;
    // Due today, but never shown on this Machine and not meeting prep: there is no occurrence to hold it against.
    const item = await itemByTitle("Print the handouts");
    expect((await forYouNow()).some((e) => e.itemId === item.id)).toBe(true);
    await decide(item, "snooze");
    await decide(item, "reopen");
    expect((await history()).length).toBe(before);
  });

  it("keeps the decision when its event cannot be written", async () => {
    const venue = await itemByTitle("Book the venue");
    await shown((await forYouNow()).filter((e) => e.itemId === venue.id));
    svc.app.db.exec("create trigger fail_history before insert on heads_up_interactions begin select raise(abort, 'disk full'); end");
    try {
      const decided = await decide(venue, "dismiss");
      expect(decided.state).toBe("dismissed");
      expect((await itemByTitle("Book the venue")).state).toBe("dismissed");
    } finally {
      svc.app.db.exec("drop trigger fail_history");
    }
  });

  it("judges whether meeting prep was in For you now by the lead time the owner set, not the default", async () => {
    // 40 minutes ahead: outside the default 15 minutes, inside the 45 the owner sets.
    await moveTo("2026-11-18T14:20:00.000Z");
    await svc.put("/for-you-now/lead-time", { minutes: 45 });
    try {
      expect((await forYouNow()).some((e) => e.itemKey === "gcal:retro")).toBe(true);
      await decide(await itemByKey("gcal:retro"), "start");
      const retro = headsUpOccurrenceId({ itemKey: "gcal:retro", reason: "meeting-prep", about: "2026-11-18T15:00:00.000Z" });
      expect((await history()).filter((e) => e.occurrenceId === retro)).toEqual([expect.objectContaining({ event: "started", at: "2026-11-18T14:20:00.000Z", inForYouNow: true })]);
    } finally {
      await svc.call("DELETE", "/for-you-now/lead-time");
    }
  });
});

describe("Not for me in the interaction history", () => {
  const notForMe = (item: AttentionItemView) => svc.call("POST", `/attention/${item.id}/decision`, { decision: "not_for_me", scope: "organiser" });

  it("records Not for me on a For you now entry against its occurrence, not as dismissed, and the occurrence never expires", async () => {
    await moveTo("2026-11-18T15:50:00.000Z");
    const demo = (await forYouNow()).find((e) => e.itemKey === "gcal:demo")!;
    expect(demo.reason).toBe("meeting-prep");
    await shown([demo]);
    const item = await itemByKey("gcal:demo");
    expect(item.notForMe.map((s) => s.id)).toContain("organiser");

    const r = await notForMe(item);
    expect(r.status).toBe(200);
    expect((await history()).filter((e) => e.occurrenceId === demo.occurrenceId)).toEqual([
      expect.objectContaining({ event: "shown" }),
      expect.objectContaining({ event: "not_for_me", itemKey: "gcal:demo", reason: "meeting-prep", at: "2026-11-18T15:50:00.000Z", about: "2026-11-18T16:00:00.000Z", inForYouNow: true }),
    ]);

    // Not for me ends the occurrence, as Dismiss does: housekeeping does not mark it expired when the meeting ends.
    await moveTo("2026-11-18T16:31:00.000Z");
    expect(await eventsOf(demo.occurrenceId)).toEqual(["shown", "not_for_me"]);
  });

  it("records nothing while Learn my timing is off, and the decision still stands", async () => {
    await moveTo("2026-11-18T16:50:00.000Z");
    const webinar = (await forYouNow()).find((e) => e.itemKey === "gcal:webinar")!;
    await shown([webinar]);
    await svc.put("/for-you-now/learning", { on: false });
    try {
      const before = await history();
      const r = await notForMe(await itemByKey("gcal:webinar"));
      expect(r.status).toBe(200);
      expect((await itemByKey("gcal:webinar")).state).toBe("dismissed");
      expect(await history()).toEqual(before);
    } finally {
      await svc.put("/for-you-now/learning", { on: true });
    }
  });
});

describe("POST /for-you-now/interactions", () => {
  it("stores what it can and drops the rest with 202", async () => {
    const good = { occurrenceId: "a".repeat(32), itemKey: "gcal:standup", reason: "meeting-prep", event: "opened", at: clock.now().toISOString() };
    const r = await svc.call("POST", "/for-you-now/interactions", {
      events: [good, { ...good, occurrenceId: "not-an-id" }, { ...good, event: "done" }, { ...good, event: "visible" }, { ...good, event: "visible", visibleMs: 4200 }, "junk"],
    });
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ stored: 2 });
    expect((await history()).filter((e) => e.occurrenceId === "a".repeat(32)).map((e) => [e.event, e.visibleMs])).toEqual([
      ["opened", null],
      ["visible", 4200],
    ]);
  });

  it("answers 202 and stores nothing when the history cannot be written", async () => {
    svc.app.db.exec("create trigger fail_history before insert on heads_up_interactions begin select raise(abort, 'disk full'); end");
    try {
      const r = await svc.call("POST", "/for-you-now/interactions", { events: [{ occurrenceId: "b".repeat(32), itemKey: "x", reason: "due-today", event: "shown", at: clock.now().toISOString() }] });
      expect(r.status).toBe(202);
      expect(r.body).toEqual({ stored: 0 });
    } finally {
      svc.app.db.exec("drop trigger fail_history");
    }
  });
});

describe("the Learn my timing switch and Clear history", () => {
  it("is on by default, with the default lead time", async () => {
    expect(await svc.get<ForYouNowSettings>("/for-you-now/settings")).toEqual({ leadTime: { minutes: 15, source: "default", updatedAt: null }, learning: true, learned: null });
  });

  it("records nothing while switched off, and changes no Inbox item, Draft or Brain file", async () => {
    const before = { items: await items(), actions: await svc.get("/actions"), brain: brain(svc.dataDir), history: (await history()).length };
    expect((await svc.put<ForYouNowSettings>("/for-you-now/learning", { on: false })).learning).toBe(false);
    expect((await svc.get<ForYouNowSettings>("/for-you-now/settings")).learning).toBe(false);

    const r = await svc.call("POST", "/for-you-now/interactions", { events: [{ occurrenceId: "c".repeat(32), itemKey: "x", reason: "due-today", event: "shown", at: clock.now().toISOString() }] });
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ stored: 0 });
    expect((await history()).length).toBe(before.history);
    expect({ items: await items(), actions: await svc.get("/actions"), brain: brain(svc.dataDir) }).toEqual({ items: before.items, actions: before.actions, brain: before.brain });

    expect((await svc.put<ForYouNowSettings>("/for-you-now/learning", { on: true })).learning).toBe(true);
  });

  it("Clear history removes this Machine's history and changes no Inbox item, Draft or Brain file", async () => {
    expect((await history()).length).toBeGreaterThan(0);
    const before = { items: await items(), actions: await svc.get("/actions"), brain: brain(svc.dataDir) };
    const r = await svc.call("DELETE", "/for-you-now/interactions");
    expect(r.status).toBe(200);
    expect(await history()).toEqual([]);
    expect({ items: await items(), actions: await svc.get("/actions"), brain: brain(svc.dataDir) }).toEqual(before);
  });

  it("refuses a switch without on", async () => {
    const r = await svc.call("PUT", "/for-you-now/learning", { on: "yes" });
    expect(r.status).toBe(400);
  });

  it("answers feature_disabled on every route while Adaptive For you now is off", async () => {
    for (const [method, path, body] of [
      ["GET", "/for-you-now/settings"],
      ["GET", "/for-you-now/interactions"],
      ["PUT", "/for-you-now/learning", { on: false }],
      ["POST", "/for-you-now/interactions", { events: [] }],
      ["DELETE", "/for-you-now/interactions"],
    ] as const) {
      const r = await off.call(method, path, body);
      expect(r.status).toBe(409);
      expect(r.body.error).toMatchObject({ code: "feature_disabled", details: { feature: "adaptive-for-you-now" } });
    }
  });
});

describe("keeping the history 90 days", () => {
  it("deletes events older than 90 days at housekeeping and keeps newer ones", async () => {
    const old = { occurrenceId: "d".repeat(32), itemKey: "x", reason: "due-today", event: "shown", at: clock.now().toISOString() };
    await svc.call("POST", "/for-you-now/interactions", { events: [old] });
    clock.skip(89 * DAY);
    await clock.advance(MINUTE);
    const fresh = { ...old, occurrenceId: "e".repeat(32), at: clock.now().toISOString() };
    await svc.call("POST", "/for-you-now/interactions", { events: [fresh] });
    expect((await history()).map((e) => e.occurrenceId)).toEqual(["d".repeat(32), "e".repeat(32)]);

    clock.skip(2 * DAY);
    await clock.advance(MINUTE);
    expect((await history()).map((e) => e.occurrenceId)).toEqual(["e".repeat(32)]);
  });
});
