import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { clockTime, type AttentionItemView } from "@attache/contracts";
import { staleReadAt, staleReadText } from "../briefing-area.ts";
import { useSignals } from "../nav-signals.ts";
import type { HeadsUpClock } from "../heads-up-clock.ts";
import { holdEntries } from "../for-you-now-hold.ts";
import { forYouNowToDraw, type DrawnEntry, type DrawnForYouNow } from "../for-you-now-answer.ts";
import { useForYouNowAnswer } from "../for-you-now-route.ts";
import { useHold } from "../hold.ts";
import { useHeadsUpRecording } from "../heads-up-recording.ts";
import type { RecordedEntry } from "../heads-up-recorder.ts";
import { DecidedRow, InboxRow, type DecidedKind } from "./InboxRow.tsx";
import { orderMark } from "../live.ts";
import { useBriefings } from "./briefings.ts";
import { useRowActions } from "./row-actions.ts";

/**
 * A decision made from an entry: it stays in its place as one line with Undo until Undo or the next decision. After
 * Undo the entry comes back in the same place, even while the list holds still without it (`undoneStands`).
 */
interface Decided {
  item: AttentionItemView;
  decision: DecidedKind;
  until: string | null;
  /** Its place in the list when it was decided. */
  at: number;
  /** The entry as it showed when it was decided, null if it was not listed. */
  entry: DrawnEntry | null;
  /** When Undo succeeded, as an `orderMark()`; null until then. */
  undoneAt: number | null;
}

/**
 * Whether an undone entry still keeps its place: while the list holds still, or until an Inbox answer asked after the
 * Undo has come back. After that the live list says where the item belongs, or that it no longer belongs here.
 */
const undoneStands = (d: Decided, held: boolean, askedAt: number | null) => d.undoneAt === null || held || askedAt === null || askedAt < d.undoneAt;

/**
 * The list as shown: while the pointer or focus is inside it, the entries and order it showed when the hold began,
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

type Shown = { entry: DrawnEntry; decided: null } | { entry: null; decided: Decided };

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

/**
 * For you now: the short list of Inbox items to act on now, each with its reason (`curateForYouNow` in the shared contracts), as Inbox rows in
 * their narrow form with Start working, Snooze and Done, opening in place. With Adaptive For you now on, the service
 * works the list out (`GET /for-you-now`) and the Dashboard draws its answer; off, or when the answer fails or does not
 * validate, the Dashboard works it out itself by the same rules (`forYouNowToDraw`). Worked out again on Home's clock,
 * when the page becomes visible and when the Inbox changes; nothing moves or leaves while the pointer or focus is
 * inside it. `onShown` hears which items it shows, so their Inbox rows carry "Suggested now". With Adaptive For you
 * now on, it tells the service which entries it showed, for how long, and which opened (`useHeadsUpRecording`).
 * `onLeadTime` hears the meeting prep lead time the list was worked out with, for Home's clock.
 */
export function ForYouNow({
  attentionOn,
  adaptiveOn,
  draftsOn,
  clock,
  onShown,
  onLeadTime,
}: {
  attentionOn: boolean;
  adaptiveOn: boolean;
  draftsOn: boolean;
  clock: HeadsUpClock;
  onShown: (ids: readonly string[]) => void;
  onLeadTime: (meetingPrepLeadMs: number) => void;
}) {
  const headingId = useId();
  const openInbox = useSignals().openInbox;
  const briefings = useBriefings(attentionOn);
  const [openId, setOpenId] = useState<string | null>(null);
  const [decidedAll, setDecided] = useState<readonly Decided[]>([]);
  const items = useMemo(() => openInbox.data?.items ?? [], [openInbox.data]);
  const answer = useForYouNowAnswer({ enabled: attentionOn && adaptiveOn, timeZone: clock.timeZone, now: clock.now, inboxAnsweredAt: openInbox.answeredAt, briefingAnsweredAt: briefings.answeredAt });
  const live = useMemo(() => forYouNowToDraw({ answer, items, briefing: briefings.data?.daily ?? null, now: clock.now, timeZone: clock.timeZone }), [answer, items, briefings.data, clock.now, clock.timeZone]);
  useEffect(() => onLeadTime(live.meetingPrepLeadMs), [live.meetingPrepLeadMs, onLeadTime]);
  const { held, holdProps } = useHold("data-item-key");
  const shown = useHeldResult(live, items, held);
  const askedAt = openInbox.askedAt;
  const decided = useMemo(() => decidedAll.filter((d) => undoneStands(d, held, askedAt)), [decidedAll, held, askedAt]);
  // An undone entry the live list has taken over, or one that no longer belongs here, gives way.
  useEffect(() => {
    if (decided.length !== decidedAll.length) setDecided((all) => all.filter((d) => undoneStands(d, held, askedAt)));
  }, [decided, decidedAll, held, askedAt]);
  const rows = useMemo(() => withDecided(shown.entries, decided, live.entries), [shown.entries, decided, live.entries]);
  useEffect(() => onShown(rows.flatMap((r) => (r.entry ? [r.entry.item.id] : []))), [rows, onShown]);
  // With Adaptive For you now on, what the owner sees and opens goes to this Machine's interaction history.
  const recorded = useMemo(() => rows.flatMap((r) => (r.entry ? [recordedEntry(r.entry)] : [])), [rows]);
  const recording = useHeadsUpRecording(attentionOn && adaptiveOn, recorded);
  const toggle = (entry: DrawnEntry) => {
    const opening = openId !== entry.item.id;
    setOpenId(opening ? entry.item.id : null);
    if (opening) recording.opened(recordedEntry(entry));
  };

  const onDecided = useCallback(
    (item: AttentionItemView, decision: DecidedKind, until: string | null) => {
      setOpenId(null);
      const at = Math.max(0, rows.findIndex((r) => r.entry?.item.id === item.id));
      const entry = rows.find((r) => r.entry?.item.id === item.id)?.entry ?? null;
      // One line with Undo at a time: the newest decision's. Undone entries keep their places.
      setDecided((all) => [...all.filter((d) => d.undoneAt !== null && d.item.id !== item.id), { item, decision, until, at, entry, undoneAt: null }]);
    },
    [rows],
  );
  const onUndone = useCallback((item: AttentionItemView) => {
    // Marked before the reload that follows Undo is asked, so only that answer or a later one can retire it.
    const undoneAt = orderMark();
    setDecided((all) => all.map((d) => (d.item.id === item.id ? { ...d, undoneAt } : d)));
  }, []);
  const { actions, undo } = useRowActions({ reload: openInbox.reload, onDecided, onUndone, draftsOn });

  if (!attentionOn)
    return (
      <section className="for-you-now quiet" aria-labelledby={headingId}>
        <h2 className="heading-section" id={headingId}>
          For you now
        </h2>
        <p className="for-you-now-quiet-text">Attention and briefings is switched off.</p>
      </section>
    );

  const failed = !!openInbox.error;
  const listed = rows.length > 0;
  // The Daily Briefing could not be read (its picks are missing) or not read again (its picks are as last read): said
  // quietly under the entries, or beside the quiet line.
  const picksFailed = !!briefings.error && !briefings.data;
  const picksShown = shown.entries.some((e) => e.reason === "picked-this-morning");
  const picksStale = staleReadAt({ failed: !!briefings.error, answeredAt: briefings.answeredAt });
  const picksNote = (picksFailed || picksStale !== null) && (
    <p className="for-you-now-quiet-text" role="status" {...(picksFailed ? { "data-picks-failed": "" } : { "data-picks-stale": "" })}>
      <PicksNote staleAt={picksFailed ? null : picksStale} picksShown={picksShown} timeZone={clock.timeZone} retry={briefings.reload} />
    </p>
  );
  return (
    <section className={`for-you-now${listed ? "" : " quiet"}`} aria-labelledby={headingId} data-for-you-now={listed ? "entries" : "quiet"} {...holdProps}>
      <div className="for-you-now-head">
        <h2 className="heading-section" id={headingId}>
          For you now
        </h2>
      </div>
      {failed ? (
        <p className="for-you-now-failed" role="alert">
          Could not read the Inbox.{" "}
          <button className="small" onClick={openInbox.reload}>
            Retry
          </button>
        </p>
      ) : listed ? (
        <>
          <ul className="inbox-rows for-you-now-rows" ref={recording.listRef}>
            {rows.map((row) =>
              row.decided ? (
                <DecidedRow key={row.decided.item.id} item={row.decided.item} decision={row.decided.decision} until={row.decided.until} onUndo={() => undo(row.decided.item)} busy={actions.busy} clock={clock} />
              ) : (
                <InboxRow key={row.entry.item.id} item={row.entry.item} open={openId === row.entry.item.id} onToggle={() => toggle(row.entry)} actions={actions} draftsOn={draftsOn} clock={clock} reason={row.entry.reasonText ?? undefined} />
              ),
            )}
          </ul>
          {shown.moreInInbox > 0 && (
            <p className="for-you-now-more">
              <a href="#inbox">{shown.moreInInbox} more in the Inbox</a>
            </p>
          )}
          {picksNote}
        </>
      ) : picksFailed ? (
        picksNote
      ) : (
        <>
          <p className="for-you-now-quiet-text" role="status">
            {openInbox.data ? shown.quiet : "Checking For you now…"}
          </p>
          {picksNote}
        </>
      )}
    </section>
  );
}
