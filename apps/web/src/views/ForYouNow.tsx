import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { clockTime, type AttentionItemView } from "@attache/contracts";
import { staleReadAt, staleReadText } from "../briefing-area.ts";
import { useSignals } from "../nav-signals.ts";
import type { HeadsUpClock } from "../heads-up-clock.ts";
import { holdEntries } from "../for-you-now-hold.ts";
import { forYouNowToDraw, type DrawnEntry, type DrawnForYouNow } from "../for-you-now-answer.ts";
import { useForYouNowAnswer } from "../for-you-now-route.ts";
import { useHeadsUpRecording } from "../heads-up-recording.ts";
import type { RecordedEntry } from "../heads-up-recorder.ts";
import { DecidedRow, InboxRow, type RowActions, type RowDecision } from "./InboxRow.tsx";
import { orderMark } from "../live.ts";
import { useBriefings } from "./briefings.ts";
import { receiptStands } from "./inbox-list.ts";
import { useRowActions } from "./row-actions.ts";

/**
 * A decision made from an entry: it stays in its place as one line with Undo until Undo, the next decision, or an
 * Inbox answer asked after it that has the item open again (the service reopened it). After Undo the entry comes back
 * in the same place, even while the list holds still without it (`lineStands`).
 */
interface Decided {
  item: AttentionItemView;
  decision: RowDecision;
  until: string | null;
  /** Its place in the list when it was decided. */
  at: number;
  /** The entry as it showed when it was decided, null if it was not listed. */
  entry: DrawnEntry | null;
  /** When the decision succeeded, as an `orderMark()`. */
  decidedAt: number;
  /** When Undo succeeded, as an `orderMark()`; null until then. */
  undoneAt: number | null;
}

/**
 * Whether a decided or undone entry still keeps its place: always while the list holds still. A decided line stands
 * until an Inbox answer asked after the decision has the item open again (`receiptStands`, as the list below has it);
 * an undone entry until an answer asked after the Undo has come back. After that the live list says where the item
 * belongs, or that it no longer belongs here.
 */
function lineStands(d: Decided, held: boolean, open: readonly AttentionItemView[], askedAt: number | null): boolean {
  if (held) return true;
  if (d.undoneAt === null) return receiptStands(d, { items: open, askedAt });
  return askedAt === null || askedAt < d.undoneAt;
}

/**
 * The list as shown: while the pointer or focus is inside the Inbox area, the entries and order it showed when the hold began,
 * each with its item's current data (`holdEntries`).
 */
function useHeldResult(live: DrawnForYouNow, items: readonly AttentionItemView[], held: boolean): DrawnForYouNow {
  const frozen = useRef(live);
  if (!held) frozen.current = live;
  const start = frozen.current;
  return useMemo(() => (held ? holdEntries(start, live, items) : live), [held, start, live, items]);
}

/**
 * How the Daily Briefing's picks were read, when it was not well: never read (the list may lack them) or not read
 * again after a good read (the list keeps the picks as last read). Never left unsaid.
 */
function PicksNote({ staleAt, picksShown, timeZone, retry }: { staleAt: number | null; picksShown: boolean; timeZone: string; retry: () => void }) {
  return (
    <>
      {staleAt === null ? "Could not read the Daily Briefing, so its picks are missing." : staleReadText({ where: "picks", showing: picksShown, at: clockTime(staleAt, timeZone) })}{" "}
      <button className="small" onClick={retry}>
        Retry
      </button>
    </>
  );
}

export type Shown = { entry: DrawnEntry; decided: null } | { entry: null; decided: Decided };

/** An entry as the interaction history knows it. */
const recordedEntry = ({ occurrenceId, item, reason, endsAt }: DrawnEntry): RecordedEntry => ({ occurrenceId, itemKey: item.key, reason, endsAt });

/**
 * The entries with each decided line in its place: over its entry while the list still holds the item (an answer
 * not yet back, or the list held under the pointer), else back where it was decided. An undone entry the shown list
 * lacks (it was read again without the item before the hold began) comes back where it was decided, as the live list
 * has it now or else as it showed.
 */
function withDecided(entries: readonly DrawnEntry[], decided: readonly Decided[], live: readonly DrawnEntry[]): Shown[] {
  const lines = new Map(decided.filter((d) => d.undoneAt === null).map((d) => [d.item.id, d]));
  const rows = entries.map((entry): Shown => {
    const line = lines.get(entry.item.id);
    return line ? { entry: null, decided: line } : { entry, decided: null };
  });
  const listed = new Set(entries.map((e) => e.item.id));
  const now = new Map(live.map((e) => [e.item.id, e]));
  const placed = (d: Decided): Shown | null => {
    if (d.undoneAt === null) return { entry: null, decided: d };
    const entry = now.get(d.item.id) ?? d.entry;
    return entry ? { entry, decided: null } : null;
  };
  return decided
    .filter((d) => !listed.has(d.item.id))
    .toSorted((a, b) => a.at - b.at)
    .reduce<Shown[]>((all, d) => {
      const row = placed(d);
      return row ? [...all.slice(0, d.at), row, ...all.slice(d.at)] : all;
    }, rows);
}

/** What the Inbox needs of For you now: the rows it draws on top of the Priority view, and their actions. */
export interface ForYouNowState {
  /** The entries and decided lines as drawn, in order; empty while nothing is urgent. */
  rows: readonly Shown[];
  /** The list as drawn (held still while the Inbox area is held): its quiet line and its entries. */
  shown: DrawnForYouNow;
  actions: RowActions;
  undo: (item: AttentionItemView) => void;
  openId: string | null;
  toggle: (entry: DrawnEntry) => void;
  /** Opens an entry's row in place, as Start working does for unread meeting prep. */
  openRow: (id: string) => void;
  listRef: (element: HTMLElement | null) => void;
  /** The Daily Briefing read behind its picks: their note says when it failed or went stale. */
  picks: { failed: boolean; staleAt: number | null; retry: () => void };
}

interface ForYouNowOptions {
  attentionOn: boolean;
  adaptiveOn: boolean;
  draftsOn: boolean;
  clock: HeadsUpClock;
  /** Whether the Inbox draws For you now: the Priority view with every type. Only a drawn list is recorded. */
  drawn: boolean;
  /** The pointer or focus is inside the Inbox area: nothing moves or leaves (`holdEntries`). */
  held: boolean;
  /** After a decision the keyboard stays in the row: on its Undo, or back on the row after Undo. */
  focusAfter: (id: string, target: "undo" | "row") => void;
  /** Hears the meeting prep lead time the list was worked out with, for Home's clock. */
  onLeadTime: (meetingPrepLeadMs: number) => void;
  /** The Inbox area's one open row (`inbox-place.ts`), in either section, and a way to change it. */
  openId: string | null;
  setOpenId: (id: string | null) => void;
}

/**
 * For you now: the short list of Inbox items to act on now, each with its reason (`curateForYouNow` in the shared
 * contracts), drawn by the Inbox as the Priority view's top section with the same `InboxRow` and row actions. With
 * Adaptive For you now on, the service works the list out (`GET /for-you-now`) and the Dashboard draws its answer;
 * off, or when the answer fails or does not validate, the Dashboard works it out itself by the same rules
 * (`forYouNowToDraw`). Worked out again on Home's clock, when the page becomes visible and when the Inbox changes;
 * nothing moves or leaves while the Inbox area is held. With Adaptive For you now on, it tells the service which
 * entries it showed, for how long, and which opened (`useHeadsUpRecording`).
 */
export function useForYouNow({ attentionOn, adaptiveOn, draftsOn, clock, drawn, held, focusAfter, onLeadTime, openId, setOpenId }: ForYouNowOptions): ForYouNowState {
  const openInbox = useSignals().openInbox;
  const briefings = useBriefings(attentionOn);
  const [decidedAll, setDecided] = useState<readonly Decided[]>([]);
  const items = useMemo(() => openInbox.data?.items ?? [], [openInbox.data]);
  const answer = useForYouNowAnswer({ enabled: attentionOn && adaptiveOn, timeZone: clock.timeZone, now: clock.now, inboxAnsweredAt: openInbox.answeredAt, briefingAnsweredAt: briefings.answeredAt });
  const live = useMemo(() => forYouNowToDraw({ answer, items, briefing: briefings.data?.daily ?? null, now: clock.now, timeZone: clock.timeZone }), [answer, items, briefings.data, clock.now, clock.timeZone]);
  useEffect(() => onLeadTime(live.meetingPrepLeadMs), [live.meetingPrepLeadMs, onLeadTime]);
  const shown = useHeldResult(live, items, held);
  const askedAt = openInbox.askedAt;
  const decided = useMemo(() => decidedAll.filter((d) => lineStands(d, held, items, askedAt)), [decidedAll, held, items, askedAt]);
  // An undone entry the live list has taken over, or one that no longer belongs here, gives way.
  useEffect(() => {
    if (decided.length !== decidedAll.length) setDecided((all) => all.filter((d) => lineStands(d, held, items, askedAt)));
  }, [decided, decidedAll, held, items, askedAt]);
  const rows = useMemo(() => withDecided(shown.entries, decided, live.entries), [shown.entries, decided, live.entries]);
  // With Adaptive For you now on, what the owner sees and opens goes to this Machine's interaction history.
  const recorded = useMemo(() => (drawn ? rows.flatMap((r) => (r.entry ? [recordedEntry(r.entry)] : [])) : []), [rows, drawn]);
  const recording = useHeadsUpRecording(attentionOn && adaptiveOn, recorded);
  const toggle = (entry: DrawnEntry) => {
    const opening = openId !== entry.item.id;
    setOpenId(opening ? entry.item.id : null);
    if (opening) recording.opened(recordedEntry(entry));
  };
  const openRow = (id: string) => {
    const entry = rows.find((r) => r.entry?.item.id === id)?.entry;
    if (entry && openId !== id) toggle(entry);
  };

  const onDecided = useCallback(
    (item: AttentionItemView, decision: RowDecision, until: string | null) => {
      setOpenId(null);
      const at = Math.max(0, rows.findIndex((r) => r.entry?.item.id === item.id));
      const entry = rows.find((r) => r.entry?.item.id === item.id)?.entry ?? null;
      // Marked now, before the reload that follows is asked, so only that answer or a later one can retire the line.
      const decidedAt = orderMark();
      // One line with Undo at a time: the newest decision's. Undone entries keep their places.
      setDecided((all) => [...all.filter((d) => d.undoneAt !== null && d.item.id !== item.id), { item, decision, until, at, entry, decidedAt, undoneAt: null }]);
      focusAfter(item.id, "undo");
    },
    [rows, focusAfter, setOpenId],
  );
  const onUndone = useCallback(
    (item: AttentionItemView) => {
      // Marked before the reload that follows Undo is asked, so only that answer or a later one can retire it.
      const undoneAt = orderMark();
      setDecided((all) => all.map((d) => (d.item.id === item.id ? { ...d, undoneAt } : d)));
      focusAfter(item.id, "row");
    },
    [focusAfter],
  );
  const { actions, undo } = useRowActions({ reload: openInbox.reload, onDecided, onUndone, draftsOn });
  const picksFailed = !!briefings.error && !briefings.data;
  const picks = { failed: picksFailed, staleAt: picksFailed ? null : staleReadAt({ failed: !!briefings.error, answeredAt: briefings.answeredAt }), retry: briefings.reload };
  return { rows, shown, actions, undo, openId, toggle, openRow, listRef: recording.listRef, picks };
}

/**
 * For you now's section at the top of the Priority view: its entries as Inbox rows, each with its reason in place of
 * the source line and opening in place, or one quiet line when nothing is urgent ("Nothing right now. Next: prep for
 * X at 14:00"). It shows no count.
 */
export function ForYouNowSection({ state, draftsOn, clock }: { state: ForYouNowState; draftsOn: boolean; clock: HeadsUpClock }) {
  const headingId = useId();
  const { rows, shown, actions, undo, openId, toggle, picks } = state;
  const listed = rows.length > 0;
  // The Daily Briefing could not be read (its picks are missing) or not read again (its picks are as last read): said
  // quietly under the entries, or beside the quiet line.
  const picksShown = shown.entries.some((e) => e.reason === "picked-this-morning");
  const picksNote = (picks.failed || picks.staleAt !== null) && (
    <p className="for-you-now-quiet-text" role="status" {...(picks.failed ? { "data-picks-failed": "" } : { "data-picks-stale": "" })}>
      <PicksNote staleAt={picks.staleAt} picksShown={picksShown} timeZone={clock.timeZone} retry={picks.retry} />
    </p>
  );
  return (
    <section className={`for-you-now${listed ? "" : " quiet"}`} aria-labelledby={headingId} data-for-you-now={listed ? "entries" : "quiet"}>
      <div className="for-you-now-head">
        <h3 className="inbox-section-title" id={headingId}>
          For you now
        </h3>
      </div>
      {listed ? (
        <>
          <ul className="inbox-rows for-you-now-rows" ref={state.listRef}>
            {rows.map((row) =>
              row.decided ? (
                <DecidedRow key={row.decided.item.id} item={row.decided.item} decision={row.decided.decision} until={row.decided.until} onUndo={() => undo(row.decided.item)} busy={actions.busy} clock={clock} />
              ) : (
                <InboxRow key={row.entry.item.id} item={row.entry.item} open={openId === row.entry.item.id} onToggle={() => toggle(row.entry)} actions={actions} draftsOn={draftsOn} clock={clock} reason={row.entry.reasonText ?? undefined} />
              ),
            )}
          </ul>
          {picksNote}
        </>
      ) : picks.failed ? (
        picksNote
      ) : (
        <>
          <p className="for-you-now-quiet-text" role="status">
            {shown.quiet}
          </p>
          {picksNote}
        </>
      )}
    </section>
  );
}
