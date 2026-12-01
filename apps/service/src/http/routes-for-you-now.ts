import {
  curateForYouNow,
  DEFAULT_MEETING_PREP_LEAD_MS,
  ForYouNowLearningInput,
  forYouNowAnswer,
  HeadsUpInteractionBatch,
  HeadsUpInteractionInput,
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
const MINUTE_MS = 60_000;

/** For you now's part of Settings on this Machine. */
function settings(app: App): ForYouNowSettings {
  // The lead time is the default until the Preference exists (#116).
  return { leadTime: { minutes: DEFAULT_MEETING_PREP_LEAD_MS / MINUTE_MS, source: "default", updatedAt: null }, learning: app.interactionHistory.learningOn(), learned: null };
}

const changed = (app: App) => app.bus.emit("event", { type: "for-you-now.changed" });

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
 * Inbox, latest Daily Briefing and clock, in the zone the client is in now. Behind Adaptive For you now.
 */
export function registerForYouNowRoutes(r: Router, app: App) {
  r.get("/for-you-now", (c): ForYouNowAnswer => {
    requireFeature(app, FEATURE);
    const zone = c.query("zone") ?? "";
    if (!zone || !knownZone(zone)) throw new HttpError(400, "invalid_zone", "Name an IANA time zone, such as Europe/Copenhagen, in zone.");
    // The open items in the Inbox's own order, as the Dashboard reads them, so the order within a reason agrees.
    const items = listItems(app.db, { states: ["open"] });
    const briefing = latestBriefings(app.db).daily;
    return forYouNowAnswer(curateForYouNow({ items, briefing, now: app.clock.now().getTime(), timeZone: zone }));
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
    changed(app);
    return { removed };
  });
  r.get("/for-you-now/settings", (): ForYouNowSettings => {
    requireFeature(app, FEATURE);
    return settings(app);
  });
  // The Learn my timing switch, on this Machine only. Off, nothing more is recorded; what was recorded stays until cleared.
  r.put("/for-you-now/learning", async (c): Promise<ForYouNowSettings> => {
    requireFeature(app, FEATURE);
    const { on } = await c.body(ForYouNowLearningInput);
    app.interactionHistory.setLearning(on);
    changed(app);
    return settings(app);
  });
}
