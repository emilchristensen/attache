import { curateForYouNow, forYouNowAnswer, SetLeadTimeRequest, type ForYouNowAnswer, type ForYouNowSettings } from "@attache/contracts";
import type { Router } from "./router.ts";
import { HttpError } from "./router.ts";
import type { App } from "../app.ts";
import { requireFeature } from "./routes-data.ts";
import { listItems } from "../attention/engine.ts";
import { latestBriefings } from "../attention/briefing.ts";
import { effectiveLeadTime, leadTimeMs, resetLeadTime, saveLeadTime } from "../preferences/lead-time.ts";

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

/** What Settings' For you now part shows. `learning` stays on until #115 builds the switch; `learned` waits for #117. */
function settings(app: App): ForYouNowSettings {
  return { leadTime: effectiveLeadTime(app.preferences), learning: true, learned: null };
}

/** A Preference lives in the data folder, so saving or resetting one needs it open. */
function requireDataFolder(app: App) {
  if (!app.memory.dataRoot) throw new HttpError(409, "needs_data_folder", "Choose a data folder first.");
}

/** A lead-time change reached the data folder: open Dashboards ask For you now and its settings again. */
function changed(app: App): ForYouNowSettings {
  app.bus.emit("event", { type: "for-you-now.changed" });
  return settings(app);
}

/**
 * `GET /for-you-now?zone=<IANA zone>`: For you now worked out by the service with the shared rules, from its own open
 * Inbox, latest Daily Briefing, clock and meeting prep lead time, in the zone the client is in now. Behind Adaptive
 * For you now, as are the Settings routes beside it.
 */
export function registerForYouNowRoutes(r: Router, app: App) {
  r.get("/for-you-now", (c): ForYouNowAnswer => {
    requireFeature(app, "adaptive-for-you-now");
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
    requireFeature(app, "adaptive-for-you-now");
    return settings(app);
  });

  /** Set the meeting prep lead time by hand: 5 to 120 whole minutes, saved as a Preference that replicates. */
  r.put("/for-you-now/lead-time", async (c): Promise<ForYouNowSettings> => {
    requireFeature(app, "adaptive-for-you-now");
    const { minutes } = await c.body(SetLeadTimeRequest);
    requireDataFolder(app);
    saveLeadTime(app.preferences, { minutes, source: "set" });
    return changed(app);
  });

  /** Reset: delete the Preference, so the default lead time applies again on every Machine. */
  r.delete("/for-you-now/lead-time", (): ForYouNowSettings => {
    requireFeature(app, "adaptive-for-you-now");
    requireDataFolder(app);
    resetLeadTime(app.preferences);
    return changed(app);
  });
}
