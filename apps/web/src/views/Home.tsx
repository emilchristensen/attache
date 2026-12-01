import { useRef, useState } from "react";
import { DEFAULT_MEETING_PREP_LEAD_MS } from "@attache/contracts";
import { useReadingPlace } from "../reading-place.ts";
import { useHomeClock } from "../heads-up-clock.ts";
import { useResource } from "../live.ts";
import { useConnections } from "../connections-view.ts";
import { HomeSearch } from "./HomeSearch.tsx";
import { DailyBriefing } from "./DailyBriefing.tsx";
import { Inbox } from "./Inbox.tsx";
import { YourDay } from "./YourDay.tsx";

/**
 * Home's areas in one column at every width, as `styles/home.css` stacks them: Search the Brain, The Daily Briefing,
 * Your day and the Inbox (For you now on top of its Priority view), with one clock for their time-dependent views. The document order is the drawn
 * order, so a keyboard and a screen reader meet them as the owner sees them.
 */
export function Home() {
  const cfg = useResource<{ features: Record<string, boolean> }>("/config", ["config.changed"]);
  const f = cfg.data?.features ?? {};
  const connections = useConnections();
  const page = useRef<HTMLElement>(null);
  const attentionOn = f.attention ?? false;
  const adaptiveOn = f["adaptive-for-you-now"] ?? false;
  // The lead time the For you now on screen was drawn with, so meeting prep comes at the boundary the list uses.
  const [meetingPrepLeadMs, setMeetingPrepLeadMs] = useState(DEFAULT_MEETING_PREP_LEAD_MS);
  const clock = useHomeClock(meetingPrepLeadMs);
  useReadingPlace(page);
  return (
    <section ref={page} className="page page-inbox" aria-label="Home">
      <HomeSearch recall={f.recall} />
      {cfg.data && <DailyBriefing attentionOn={attentionOn} clock={clock} />}
      <div className="home-areas">
        {cfg.data && <YourDay clock={clock} enabled={attentionOn} />}
        <Inbox attentionOn={cfg.data ? attentionOn : null} adaptiveOn={adaptiveOn} draftsOn={f.drafts ?? false} connections={connections.status} clock={clock} onLeadTime={setMeetingPrepLeadMs} />
      </div>
    </section>
  );
}
