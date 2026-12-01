import { useCallback, useRef, useState } from "react";
import { DEFAULT_MEETING_PREP_LEAD_MS } from "@attache/contracts";
import { useReadingPlace } from "../reading-place.ts";
import { useHomeClock } from "../heads-up-clock.ts";
import { useResource } from "../live.ts";
import { useConnections } from "../connections-view.ts";
import { HomeSearch } from "./HomeSearch.tsx";
import { ForYouNow } from "./ForYouNow.tsx";
import { DailyBriefing } from "./DailyBriefing.tsx";
import { Inbox } from "./Inbox.tsx";
import { YourDay } from "./YourDay.tsx";

const NOTHING_SUGGESTED: ReadonlySet<string> = new Set();

/** The same items, in any order: a new set only when what For you now shows changed. */
const sameItems = (a: ReadonlySet<string>, b: readonly string[]) => a.size === b.length && b.every((id) => a.has(id));

/**
 * Home's areas in one column at every width, as `styles/home.css` stacks them: Search the Brain, The Daily Briefing,
 * Your day, For you now and the Inbox, with one clock for their time-dependent views. The document order is the drawn
 * order, so a keyboard and a screen reader meet them as the owner sees them.
 */
export function Home() {
  const cfg = useResource<{ features: Record<string, boolean> }>("/config", ["config.changed"]);
  const f = cfg.data?.features ?? {};
  const connections = useConnections();
  const [suggested, setSuggested] = useState<ReadonlySet<string>>(NOTHING_SUGGESTED);
  const onShown = useCallback((ids: readonly string[]) => setSuggested((prev) => (sameItems(prev, ids) ? prev : new Set(ids))), []);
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
        {cfg.data && <ForYouNow attentionOn={attentionOn} adaptiveOn={adaptiveOn} draftsOn={f.drafts ?? false} clock={clock} onShown={onShown} onLeadTime={setMeetingPrepLeadMs} />}
        <Inbox attentionOn={cfg.data ? attentionOn : null} draftsOn={f.drafts ?? false} connections={connections.status} suggested={suggested} clock={clock} />
      </div>
    </section>
  );
}
