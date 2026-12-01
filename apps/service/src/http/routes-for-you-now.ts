import {
  curateForYouNow,
  ForYouNowLearningInput,
  forYouNowAnswer,
  HeadsUpInteractionBatch,
  HeadsUpInteractionInput,
  SetLeadTimeRequest,
  type ClearedInteractionHistory,
  type ForYouNowAnswer,
  type ForYouNowSettings,
  type HeadsUpInteractionReceipt,
  type InteractionHistoryView,
} from "@attache/contracts";
import type { Router } from "./router.ts";
import { HttpError } from "./router.ts";
import type { App } from "../app.ts";
import { requireFeature } from "./routes-data.ts";
import { listItems } from "../attention/engine.ts";
import { latestBriefings } from "../attention/briefing.ts";
import { effectiveLeadTime, leadTimeMs, resetLeadTime, saveLeadTime } from "../preferences/lead-time.ts";
import { UnknownLearnedLeadTimeError } from "../for-you-now/learned-lead-times.ts";

/** Whether `zone` is an IANA time zone this runtime knows, aliases such as "UTC" included. */
function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    // Intl refuses an unknown zone with a RangeError; that is the answer, not a failure.
    return false;
  }
}

const FEATURE = "adaptive-for-you-now";

/**
 * What Settings' For you now part shows: the lead time in force (a Preference, read fresh), this Machine's Learn my
 * timing switch and the learned lead time waiting for review here.
 */
function settings(app: App): ForYouNowSettings {
  return { leadTime: effectiveLeadTime(app.preferences), learning: app.interactionHistory.learningOn(), learned: app.learnedLeadTimes.waiting() };
}

/** Decide the waiting learned lead time `id`; one that is no longer waiting is 404, so a second Dashboard's click is told. */
function decideLearned(app: App, decide: () => void): ForYouNowSettings {
  try {
    decide();
  } catch (e) {
    if (e instanceof UnknownLearnedLeadTimeError) throw new HttpError(404, "not_found", e.message);
    throw e;
  }
  return changed(app);
}

/** A Preference lives in the data folder, so saving or resetting one needs it open. */
function requireDataFolder(app: App) {
  if (!app.memory.dataRoot) throw new HttpError(409, "needs_data_folder", "Choose a data folder first.");
}

/** Something For you now's settings show changed: open Dashboards ask For you now and its settings again. */
function changed(app: App): ForYouNowSettings {
  app.bus.emit("event", { type: "for-you-now.changed" });
  return settings(app);
}

/**
 * `POST /for-you-now/interactions`: what a Dashboard saw of For you now. Always 202: each event the service cannot
 * read is dropped, and a batch it cannot store is dropped whole, both logged, since nothing the owner does may wait
 * on or fail with the history. Nothing is stored while Learn my timing is off.
 */
function recordInteractions(app: App, events: readonly unknown[]): HeadsUpInteractionReceipt {
  const parsed = events.map((e) => HeadsUpInteractionInput.safeParse(e));
  const readable = parsed.flatMap((p) => (p.success ? [p.data] : []));
  const unreadable = parsed.flatMap((p, index) => (p.success ? [] : [{ index, issues: p.error.issues.map((i) => `${i.path.join(".") || "event"}: ${i.message}`) }]));
  if (unreadable.length) app.log.warn("Dropped interaction events the service could not read", { dropped: unreadable });
  try {
    return { stored: app.interactionHistory.recordClientEvents(readable) };
  } catch (e) {
    app.log.warn("Could not store interaction events; dropped them", { count: readable.length, error: (e as Error).message });
    return { stored: 0 };
  }
}

/**
 * `GET /for-you-now?zone=<IANA zone>`: For you now worked out by the service with the shared rules, from its own open
 * Inbox, latest Daily Briefing, clock and meeting prep lead time, in the zone the client is in now. Behind Adaptive
 * For you now, as are the Settings routes beside it.
 */
export function registerForYouNowRoutes(r: Router, app: App) {
  r.get("/for-you-now", (c): ForYouNowAnswer => {
    requireFeature(app, FEATURE);
    const zone = c.query("zone") ?? "";
    if (!zone || !knownZone(zone)) throw new HttpError(400, "invalid_zone", "Name an IANA time zone, such as Europe/Copenhagen, in zone.");
    // The open items in the Inbox's own order, as the Dashboard reads them, so the order within a reason agrees.
    const items = listItems(app.db, { states: ["open"] });
    const briefing = latestBriefings(app.db).daily;
    // Read on every answer, so a lead time another Machine saved applies as soon as it is pulled.
    const meetingPrepLeadMs = leadTimeMs(effectiveLeadTime(app.preferences));
    return forYouNowAnswer(curateForYouNow({ items, briefing, now: app.clock.now().getTime(), timeZone: zone, meetingPrepLeadMs }));
  });

  r.get("/for-you-now/settings", (): ForYouNowSettings => {
    requireFeature(app, FEATURE);
    return settings(app);
  });

  /** Set the meeting prep lead time by hand: 5 to 120 whole minutes, saved as a Preference that replicates. */
  r.put("/for-you-now/lead-time", async (c): Promise<ForYouNowSettings> => {
    requireFeature(app, FEATURE);
    const { minutes } = await c.body(SetLeadTimeRequest);
    requireDataFolder(app);
    saveLeadTime(app.preferences, { minutes, source: "set" });
    app.learnedLeadTimes.noteHandChange();
    return changed(app);
  });

  /** Reset: delete the Preference, so the default lead time applies again on every Machine. */
  r.delete("/for-you-now/lead-time", (): ForYouNowSettings => {
    requireFeature(app, FEATURE);
    requireDataFolder(app);
    resetLeadTime(app.preferences);
    app.learnedLeadTimes.noteHandChange();
    return changed(app);
  });

  /** Use it: the waiting learned lead time becomes the Preference (source learned, with its evidence) on every Machine. */
  r.post("/for-you-now/learned/:id/use", (c): ForYouNowSettings => {
    requireFeature(app, FEATURE);
    requireDataFolder(app);
    return decideLearned(app, () => app.learnedLeadTimes.use(c.params.id!));
  });

  /** Reject: the lead time stays; the same value is offered again only on newer evidence. */
  r.post("/for-you-now/learned/:id/reject", (c): ForYouNowSettings => {
    requireFeature(app, FEATURE);
    return decideLearned(app, () => app.learnedLeadTimes.reject(c.params.id!));
  });

  r.post("/for-you-now/interactions", async (c) => {
    requireFeature(app, FEATURE);
    const { events } = await c.body(HeadsUpInteractionBatch);
    return { __status: 202, body: recordInteractions(app, events) };
  });
  // What this Machine recorded, so the owner (and any client) can see it; it never leaves this Machine otherwise.
  r.get("/for-you-now/interactions", (): InteractionHistoryView => {
    requireFeature(app, FEATURE);
    return { events: app.interactionHistory.events() };
  });
  // Clear history: this Machine's interaction history only. No Inbox item, Draft or Brain file changes.
  r.delete("/for-you-now/interactions", (): ClearedInteractionHistory => {
    requireFeature(app, FEATURE);
    const removed = app.interactionHistory.clear();
    // The offer came from the history, so it goes with it; an approved lead time stays.
    app.learnedLeadTimes.withdraw();
    changed(app);
    return { removed };
  });
  // The Learn my timing switch, on this Machine only. Off, nothing more is recorded; what was recorded stays until cleared.
  r.put("/for-you-now/learning", async (c): Promise<ForYouNowSettings> => {
    requireFeature(app, FEATURE);
    const { on } = await c.body(ForYouNowLearningInput);
    app.interactionHistory.setLearning(on);
    // Off, nothing is offered: a waiting offer is withdrawn. On again, the rule reads what the history still holds.
    app.refreshLearnedLeadTime({ changed: true });
    return settings(app);
  });
}
