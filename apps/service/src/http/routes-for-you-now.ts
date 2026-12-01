import { curateForYouNow, forYouNowAnswer, type ForYouNowAnswer } from "@attache/contracts";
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

/**
 * `GET /for-you-now?zone=<IANA zone>`: For you now worked out by the service with the shared rules, from its own open
 * Inbox, latest Daily Briefing and clock, in the zone the client is in now. Behind Adaptive For you now.
 */
export function registerForYouNowRoutes(r: Router, app: App) {
  r.get("/for-you-now", (c): ForYouNowAnswer => {
    requireFeature(app, "adaptive-for-you-now");
    const zone = c.query("zone") ?? "";
    if (!zone || !knownZone(zone)) throw new HttpError(400, "invalid_zone", "Name an IANA time zone, such as Europe/Copenhagen, in zone.");
    // The open items in the Inbox's own order, as the Dashboard reads them, so the order within a reason agrees.
    const items = listItems(app.db, { states: ["open"] });
    const briefing = latestBriefings(app.db).daily;
    return forYouNowAnswer(curateForYouNow({ items, briefing, now: app.clock.now().getTime(), timeZone: zone }));
  });
}
