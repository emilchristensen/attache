/** Inbox items and a Daily Briefing for For you now tests, on 18 November 2026 at 09:00 UTC (10:00 in Copenhagen). */
import { curateForYouNow, type AttentionItemView, type BriefingView, type ForYouNowInput } from "@attache/contracts";

export const CPH = "Europe/Copenhagen";
export const NOW = "2026-11-18T09:00:00Z";

export function item(id: string, over: Partial<AttentionItemView> = {}): AttentionItemView {
  return {
    id,
    key: `key:${id}`,
    kind: "pending_reply",
    title: `Reply to ${id}`,
    summary: "",
    why: null,
    sourceKind: "gmail",
    connectionId: "gmail",
    url: null,
    dueAt: null,
    priority: 50,
    state: "open",
    snoozeUntil: null,
    startedAt: null,
    evidence: [],
    firstSeenAt: "2026-11-18T08:00:00Z",
    updatedAt: "2026-11-18T08:00:00Z",
    actionId: null,
    actionStatus: null,
    changedSinceDecision: false,
    draftable: null,
    meeting: null,
    notForMe: [],
    notForMeRule: null,
    signalRule: null,
    ...over,
  };
}

export function prep(id: string, start = "2026-11-18T09:12:00Z", over: Partial<AttentionItemView> = {}): AttentionItemView {
  return item(id, {
    kind: "meeting_prep",
    title: `Prepare for ${id}`,
    sourceKind: "gcal",
    connectionId: "gcal",
    dueAt: start,
    meeting: { start, end: "2026-11-18T10:00:00Z", meetLink: null, attendees: [] },
    ...over,
  });
}

export function briefing(topPicks: string[] = [], over: Partial<BriefingView> = {}): BriefingView {
  return { ...dailyBriefing(topPicks), ...over };
}

export function dailyBriefing(topPicks: string[]): BriefingView {
  return { id: "b1", kind: "daily", createdAt: "2026-11-18T07:00:00Z", since: null, summary: "", sections: [], lead: null, topPicks, updates: [], coverage: [], counts: { open: 0, new: 0, changed: 0, drafts: 0, proposals: 0, failedSources: 0 }, deliverablePath: null };
}

/** For you now for `items` at `NOW` in Copenhagen, with no briefing, unless `over` says otherwise. */
export const decide = (items: AttentionItemView[], over: Partial<ForYouNowInput> = {}) => curateForYouNow({ items, briefing: null, now: Date.parse(NOW), timeZone: CPH, ...over });
