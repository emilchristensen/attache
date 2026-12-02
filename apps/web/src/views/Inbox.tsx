import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { plural, type AttentionItemView } from "@attache/contracts";
import { useResource } from "../live.ts";
import { Empty, Link, Loading, TurnOnInSettings } from "../components/ui.tsx";
import { GroupFailure } from "../components/GroupFailure.tsx";
import { choiceGroup, ChoiceMenu } from "../components/ChoiceMenu.tsx";
import { Logo } from "../components/Logo.tsx";
import type { ConnectionsStatus } from "../connection-status.ts";
import { emptyInbox, inboxReach, type EmptyInbox } from "../inbox-empty.ts";
import { approvalsHref } from "../routes.ts";
import { anchorOf, useReturnToAnchor } from "./inbox-return.ts";
import { useSignals } from "../nav-signals.ts";
import { AttentionDot } from "../components/AttentionDot.tsx";
import type { HeadsUpClock } from "../heads-up-clock.ts";
import { ALL_TYPES, groupRows, listedNow, PAGE_SIZE, pageLabel, revealRow, showNewLine, typeOptions, withType } from "../inbox-view.ts";
import { useHold } from "../hold.ts";
import { snoozeChoices } from "../inbox-rows.ts";
import { INBOX_VIEWS, useInboxPlace, viewMenuWords, type InboxViewId } from "../inbox-place.ts";
import { moveAmongRows, useRowKeys, type RowKey } from "../shortcuts.ts";
import { DecidedRow, InboxRow, type DecidedKind, type RowActions, type RowDecision } from "./InboxRow.tsx";
import { useInboxList, type ListEntry } from "./inbox-list.ts";
import { useRowActions } from "./row-actions.ts";
import { ForYouNowSection, useForYouNow, type ForYouNowState } from "./ForYouNow.tsx";
import { inboxSections, keepRemoved } from "../inbox-sections.ts";

/**
 * The empty open list: exactly what is known (`inbox-empty.ts`), with the logo without its dot only beside "Nothing
 * needs you.", a link to Approvals when decisions wait there, and Retry when the count could not be read.
 */
function InboxEmpty({ empty, retry }: { empty: EmptyInbox; retry: (() => void) | null }) {
  return (
    <div className="inbox-empty" data-inbox-empty={empty.clear ? "clear" : "open"} role="status">
      {empty.clear && <Logo size={40} attention={false} />}
      <div className="inbox-empty-words">
        <p className="inbox-empty-title">{empty.title}</p>
        {empty.lines.map((l) => (
          <p key={l.text} className="inbox-empty-line">
            {l.link === "approvals" ? <Link to={approvalsHref()}>{l.text}</Link> : l.text}
          </p>
        ))}
        {empty.retry && retry && (
          <button className="small" onClick={retry}>
            Retry
          </button>
        )}
      </div>
    </div>
  );
}

/** What each decision key decides on the focused row. */
const KEY_DECISION: Readonly<Partial<Record<RowKey, RowDecision>>> = { start: "start", done: "done", snooze: "snooze", dismiss: "dismiss" };

/**
 * The Inbox heading with Home's decision count beside it ("4 need you here"), while the navigation leaves Home's
 * number out, and the View menu. The number does not show while the open list failed (`failed`).
 */
function InboxHeading({ id, children, failed = false }: { id: string; children?: ReactNode; failed?: boolean }) {
  const signals = useSignals();
  const home = signals.count.home;
  // While the open list itself failed the heading makes no claim beside it; the total stays in the shell.
  const needYou = home.count > 0 && !failed ? `${home.exact ? "" : "At least "}${home.count} ${home.count === 1 && home.exact ? "needs" : "need"} you here` : null;
  return (
    <div className="inbox-head">
      <div className="inbox-title">
        <h2 className="heading-section" id={id}>
          Inbox
        </h2>
        {needYou && (
          <span className="need-you" data-need-you>
            <AttentionDot decorative />
            {needYou}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

interface ViewMenuProps {
  /** The rows the type choices count; null before the first answer and after a failed one. */
  items: readonly AttentionItemView[] | null;
  type: string;
  view: InboxViewId;
  onType: (type: string) => void;
  onView: (view: InboxViewId) => void;
}

/** The one View menu: the view choice, then the type filter while there are rows to count. */
function ViewMenu({ items, type, view, onType, onView }: ViewMenuProps) {
  // Nothing to count (no answer yet, a failed one, or an empty list with no type chosen): no "All types (0)".
  const options = useMemo(() => (items && (items.length > 0 || type !== ALL_TYPES) ? typeOptions(items, type) : null), [items, type]);
  const groups = [choiceGroup({ name: "View", choices: INBOX_VIEWS, chosen: view, onChoose: onView }), ...(options ? [choiceGroup({ name: "Type", choices: options, chosen: type, onChoose: onType })] : [])];
  const typeLabel = type === ALL_TYPES ? null : (options?.find((o) => o.id === type)?.label ?? null);
  return (
    <div className="inbox-tools">
      <ChoiceMenu name="View" shown={viewMenuWords(view, typeLabel)} groups={groups} />
    </div>
  );
}

/** "Show 3 new items": a line under the heading, drawn while `shown` (`inbox-view.ts` `showNewLine`). */
function ShowNew({ shown, arrivals, onShowNew }: { shown: boolean; arrivals: number; onShowNew: () => void }) {
  if (!shown || arrivals === 0) return null;
  return (
    <button className="inbox-show-new" data-show-new onClick={onShowNew}>
      Show {plural(arrivals, "new item")}
    </button>
  );
}

interface RowsProps {
  entries: readonly ListEntry[];
  clock: { now: number; timeZone: string };
  openId: string | null;
  onToggle: (id: string) => void;
  actions: RowActions;
  draftsOn: boolean;
  onUndo: (entry: ListEntry) => void;
}

function Rows({ entries, clock, openId, onToggle, actions, draftsOn, onUndo }: RowsProps) {
  return (
    <ul className="inbox-rows">
      {entries.map((e) =>
        e.decided ? (
          <DecidedRow key={e.item.id} item={e.item} decision={e.decided.decision} until={e.decided.until} onUndo={e.decided.decision === "reopen" ? null : () => onUndo(e)} busy={actions.busy} clock={clock} />
        ) : (
          <InboxRow key={e.item.id} item={e.item} open={openId === e.item.id} onToggle={() => onToggle(e.item.id)} actions={actions} draftsOn={draftsOn} clock={clock} />
        ),
      )}
    </ul>
  );
}

/** After a decision the keyboard stays in the row: on its Undo, or back on the row after Undo or Show new items. */
function useFocusAfter(): (id: string, target: "undo" | "row") => void {
  const want = useRef<{ id: string; target: "undo" | "row" } | null>(null);
  useEffect(() => {
    if (!want.current) return;
    const row = document.querySelector<HTMLElement>(`#inbox [data-inbox-row][data-item-id="${CSS.escape(want.current.id)}"]`);
    const target = row?.querySelector<HTMLElement>(want.current.target === "undo" ? "[data-undo]" : "[data-row-toggle]");
    if (!target) return;
    target.focus();
    want.current = null;
  });
  return useCallback((id, target) => {
    want.current = { id, target };
  }, []);
}

/** A list of rows the keys act on: its row actions and its open row. */
interface KeyedList {
  actions: RowActions;
  openId: string | null;
  openRow: (id: string) => void;
}

/**
 * `j`/`k` move between the Inbox area's rows as one list, For you now's first; the decision keys, once switched on,
 * decide on the focused row in either section, and `w` takes Start working's first step as the button does.
 */
function useInboxKeys(live: readonly AttentionItemView[] | null, list: KeyedList, forYouNow: KeyedList): void {
  const onRowKey = useCallback(
    (key: RowKey): boolean => {
      if (key === "next" || key === "previous") return moveAmongRows([...document.querySelectorAll<HTMLElement>("#inbox [data-row-toggle]")], key);
      const row = document.activeElement?.closest<HTMLElement>("#inbox [data-inbox-row]") ?? null;
      // A row in For you now is decided there, so its line with Undo takes the row's place in that section.
      const { actions, openId, openRow } = row?.closest("[data-for-you-now]") ? forYouNow : list;
      const decision = KEY_DECISION[key];
      const item = live?.find((i) => i.id === row?.dataset.itemId);
      if (!decision || !item || item.state !== "open" || actions.busy) return false;
      if (decision === "start") void actions.start(item, { open: openId === item.id, openRow: () => openRow(item.id) });
      else void actions.decide(item, decision, decision === "snooze" ? snoozeChoices(new Date())[1]!.iso : undefined);
      return true;
    },
    [live, list, forYouNow],
  );
  useRowKeys(onRowKey);
}

/**
 * The rows as shown: while the pointer or focus holds the Inbox area, a row that left keeps its place
 * (`keepRemoved`) until the hold ends. A new view or type starts afresh.
 */
function useHeldRows(rows: readonly ListEntry[], held: boolean, listKey: string): readonly ListEntry[] {
  const last = useRef<{ key: string; rows: readonly ListEntry[] }>({ key: listKey, rows });
  const shown = useMemo(() => (held && last.current.key === listKey ? keepRemoved(last.current.rows, rows) : rows), [held, listKey, rows]);
  useEffect(() => {
    last.current = { key: listKey, rows: shown };
  });
  return shown;
}

/** The items of For you now's rows as drawn, decided lines included, for the split. */
const forYouNowRows = (rows: ForYouNowState["rows"]) => rows.map((r) => ({ item: r.entry ? r.entry.item : r.decided.item }));

/**
 * The Inbox area. Its default view, Priority, draws For you now on top and Everything else below, the open items For
 * you now does not hold (`inboxSections`); every other view and any type filter draws one plain list of every matching
 * item. `attentionOn` is null until the feature switches are known.
 * `connections` is the shell's Connections status: an empty list says nothing needs the owner only when the count is
 * exactly zero and every source was read, and names what was read otherwise (`inbox-empty.ts`). A failed request
 * shows as a failure row with Retry, never as an empty list: on first load alone, after a good load above the rows it
 * keeps and their time. Meeting prep whose meeting has ended leaves at that instant, until the service resolves it.
 * `clock` is Home's, so a meeting leaves both sections at the same instant; `onLeadTime` hears the meeting prep lead
 * time For you now was worked out with, for that clock. While the pointer or focus is inside the area, nothing moves
 * or leaves in either section (#88's hold rule).
 */
export function Inbox({
  attentionOn,
  adaptiveOn,
  draftsOn,
  connections,
  clock,
  onLeadTime,
}: {
  attentionOn: boolean | null;
  adaptiveOn: boolean;
  draftsOn: boolean;
  connections: ConnectionsStatus;
  clock: HeadsUpClock;
  onLeadTime: (meetingPrepLeadMs: number) => void;
}) {
  const [place, setPlace] = useInboxPlace();
  const [said, setSaid] = useState("");
  const heading = useId();
  const hiddenView = place.view === "hidden";
  const order = place.view === "newest" ? "newest" : "priority";
  // The open rows are the shell's request behind the count, so the rows, their Retry and the count agree.
  const signals = useSignals();
  const open = signals.openInbox;
  const section = useRef<HTMLElement>(null);
  const hidden = useResource<{ items: AttentionItemView[] }>(attentionOn && hiddenView ? "/attention?state=dismissed,snoozed" : null, ["attention.changed", "actions.changed"]);
  const source = hiddenView ? hidden : open;
  // A switched-off feature is not a failure: Home says the Inbox is off instead.
  const failure = source.error && source.error.code !== "feature_disabled" ? source.error : null;
  const answered = source.data?.items ?? null;
  const live = useMemo(() => (answered && !hiddenView ? listedNow(answered, clock.now) : answered), [answered, hiddenView, clock.now]);
  const focusAfter = useFocusAfter();
  // The hold covers the whole area: both sections, the heading and Show new items.
  const { held, holdProps } = useHold();
  const drawsForYouNow = place.view === "priority" && place.type === ALL_TYPES;
  const setOpenId = useCallback((openId: string | null) => setPlace({ openId }), [setPlace]);
  const forYouNow = useForYouNow({ attentionOn: attentionOn === true, adaptiveOn, draftsOn, clock, drawn: drawsForYouNow, held, focusAfter, onLeadTime, openId: place.openId, setOpenId });
  const forYouNowItems = useMemo(() => forYouNowRows(forYouNow.rows), [forYouNow.rows]);
  // An item For you now draws takes its place in the list's snapshot, so when its reason ends it shows in Everything
  // else where it belongs, not as a new item.
  const inForYouNow = useMemo(() => new Set(drawsForYouNow ? forYouNowItems.map((r) => r.item.id) : []), [drawsForYouNow, forYouNowItems]);
  const list = useInboxList(live, source.askedAt, hiddenView ? "hidden" : order, order, inForYouNow);
  const listKey = `${place.view}:${place.type}`;
  const sections = useMemo(() => inboxSections({ view: place.view, type: place.type, forYouNow: forYouNowItems, rows: list.entries }), [place.view, place.type, forYouNowItems, list.entries]);
  const typed = useHeldRows(sections.rows, held, listKey);
  const arrivals = useMemo(() => withType(list.arrivals, place.type), [list.arrivals, place.type]);
  const expanded = useMemo(() => new Set(place.expanded), [place.expanded]);
  const grouped = place.view === "grouped" ? groupRows(typed.map((e) => e.item), expanded, null) : null;
  const shown = grouped ? typed : typed.slice(0, place.shown);

  // A decision moves an item between the open list and Hidden, so both are asked again.
  const reloadOpen = open.reload;
  const reloadHidden = hidden.reload;
  const reload = useCallback(() => {
    reloadOpen();
    if (hiddenView) reloadHidden();
  }, [reloadOpen, reloadHidden, hiddenView]);
  const { decided } = list;
  const onDecided = useCallback(
    (item: AttentionItemView, decision: DecidedKind, until: string | null) => {
      decided(item, decision, until);
      focusAfter(item.id, "undo");
    },
    [decided, focusAfter],
  );
  const { actions, undo } = useRowActions({
    reload,
    onDecided,
    onUndone: (item) => focusAfter(item.id, "row"),
    // Coming back from the Draft finds the open row where it stood.
    beforeViewDraft: () => setPlace({ anchor: place.openId ? anchorOf(place.openId) : null }),
    draftsOn,
  });
  const openRow = useCallback((id: string) => setPlace({ openId: id }), [setPlace]);
  const keyedList = useMemo(() => ({ actions, openId: place.openId, openRow }), [actions, place.openId, openRow]);
  const keyedForYouNow = { actions: forYouNow.actions, openId: forYouNow.openId, openRow: forYouNow.openRow };
  useInboxKeys(live, keyedList, keyedForYouNow);

  // The line waits to appear, and to go, while the pointer or focus holds the Inbox and it has rows to move.
  const [lineShown, setLineShown] = useState(false);
  const lineNow = showNewLine(lineShown, arrivals.length, held && list.entries.length > 0);
  if (lineNow !== lineShown) setLineShown(lineNow);
  const showNew = () => {
    const first = arrivals[0]?.id;
    setLineShown(false);
    setSaid(`${plural(arrivals.length, "new item")} added.`);
    list.showNew();
    if (first) focusAfter(first, "row");
  };
  const toggle = (id: string) => setPlace({ openId: place.openId === id ? null : id });
  const settled = useCallback(() => setPlace({ anchor: null }), [setPlace]);
  // Back from a Draft, the row it was opened from is shown first (new items may have moved it past the shown rows).
  const reveal = place.anchor ? revealRow(place.anchor.id, typed.map((e) => e.item), { grouped: grouped !== null, shown: place.shown, expanded: place.expanded }) : null;
  useEffect(() => {
    if (reveal) setPlace(reveal);
  }, [reveal, setPlace]);
  useReturnToAnchor(section, place.anchor, attentionOn === true && list.entries.length > 0 && reveal === null, settled);
  const empty =
    live && !failure && !hiddenView && list.entries.length === 0 && arrivals.length === 0
      ? emptyInbox({ count: signals.count, reach: inboxReach(connections), failed: signals.countFailures, now: clock.now, timeZone: clock.timeZone })
      : null;
  const rowsProps = { clock, openId: place.openId, onToggle: toggle, actions, draftsOn, onUndo: (e: ListEntry) => undo(e.item) };
  // For you now shows once the list has answered and is not empty: an empty Inbox says what is known instead.
  const forYouNowShown = sections.forYouNow !== null && live !== null && !empty && (list.entries.length > 0 || arrivals.length > 0);

  if (attentionOn === null)
    return (
      <section id="inbox" className="inbox" aria-labelledby={heading}>
        <InboxHeading id={heading} />
        <Loading label="Loading the Inbox" />
      </section>
    );
  if (!attentionOn)
    return (
      <section id="inbox" className="inbox" aria-labelledby={heading}>
        <InboxHeading id={heading} />
        <div className="inbox-empty" data-inbox-empty="off" role="status">
          <div className="inbox-empty-words">
            <p className="inbox-empty-title">Attention and briefings is off.</p>
            <p className="inbox-empty-line">Nothing is read for the Inbox, so this is not a claim that nothing needs you. Search still works.</p>
            <TurnOnInSettings />
          </div>
        </div>
      </section>
    );

  return (
    <section ref={section} id="inbox" className="inbox" aria-labelledby={heading} {...holdProps}>
      <InboxHeading id={heading} failed={!hiddenView && failure !== null}>
        <ViewMenu
          items={live}
          type={place.type}
          view={place.view}
          onType={(type) => setPlace({ type, shown: PAGE_SIZE })}
          onView={(view) => {
            setPlace({ view, shown: PAGE_SIZE, openId: null, expanded: [] });
          }}
        />
      </InboxHeading>
      <ShowNew shown={lineNow} arrivals={arrivals.length} onShowNew={showNew} />
      <p className="sr-only" role="status">
        {arrivals.length ? `${plural(arrivals.length, "new item")} waiting.${lineNow ? " Show new items adds them." : ""}` : said}
      </p>
      {hiddenView && <p className="inbox-hidden-note">Snoozed, dismissed and Not for me items. Reopen one to bring it back.</p>}
      {failure && <GroupFailure what={hiddenView ? "Hidden items" : "The Inbox"} error={failure} answeredAt={source.answeredAt} retry={source.reload} retained={live !== null} />}
      {!failure && ((source.loading && !source.data) || (live && !hiddenView && list.entries.length === 0 && arrivals.length === 0 && !empty)) && <Loading label="Loading the Inbox" />}
      {!failure && live && list.entries.length === 0 && arrivals.length > 0 && <p className="inbox-none">New items arrived. Show new items adds them.</p>}
      {!failure && live && list.entries.length === 0 && arrivals.length === 0 && hiddenView && <Empty title="Nothing snoozed or dismissed" />}
      {empty && <InboxEmpty empty={empty} retry={signals.countRetry} />}
      {forYouNowShown && <ForYouNowSection state={forYouNow} draftsOn={draftsOn} clock={clock} />}
      {forYouNowShown && (
        <h3 className="inbox-section-title inbox-everything-else" data-everything-else>
          Everything else <span className="inbox-family-count">{typed.length}</span>
        </h3>
      )}
      {live && typed.length === 0 && list.entries.length > 0 && <p className="inbox-none">{forYouNowShown ? "Nothing else is open." : "No items of this type."}</p>}
      {grouped
        ? grouped.map((g) => (
            <section key={g.family} id={`attention-${g.family}`} className="inbox-family" aria-label={g.label} data-family={g.family}>
              <h3 className="inbox-family-title">
                {g.label} <span className="inbox-family-count">{g.total}</span>
              </h3>
              <Rows entries={typed.filter((e) => g.rows.some((i) => i.id === e.item.id))} {...rowsProps} />
              {g.hidden > 0 && (
                <button className="small inbox-show-all" onClick={() => setPlace({ expanded: [...place.expanded, g.family] })}>
                  Show all {g.total}
                </button>
              )}
            </section>
          ))
        : shown.length > 0 && <Rows entries={shown} {...rowsProps} />}
      {!grouped && typed.length > 0 && (
        <div className="inbox-more">
          <span className="inbox-range" data-range>
            {pageLabel(shown.length, typed.length)}
          </span>
          {shown.length < typed.length && <button onClick={() => setPlace({ shown: place.shown + PAGE_SIZE })}>Load more</button>}
        </div>
      )}
    </section>
  );
}
