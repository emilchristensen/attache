import { useId, useState, type Ref } from "react";
import { rowText, type AttentionItemView } from "@attache/contracts";
import { TypeIcon } from "../components/TypeIcon.tsx";
import { Icon } from "../components/icons.tsx";
import { IconAction } from "../components/IconAction.tsx";
import { usePopover } from "../components/menu.ts";
import { Tag } from "../components/Tag.tsx";
import { useOpenEvidence } from "../components/Evidence.tsx";
import { hueClass } from "../theme/hues.ts";
import { inboxType } from "../inbox-types.ts";
import { draftTag, rowTime, rowWhy, snoozeChoices, untilText } from "../inbox-rows.ts";
import { openDraftId } from "../linked-draft.ts";
import { ROW_ACTIONS, lineActions, openedActions, type RowActionId } from "../row-action-set.ts";
import { DELIVERY_UNCONFIRMED, unconfirmedDraftId } from "../delivery.ts";
import { DeliveryUnconfirmed } from "./InboxDelivery.tsx";
import { MeetingPrepDetail } from "./MeetingPrepDetail.tsx";
import { useReadPrep } from "./row-actions.ts";
import { NotForMePanel } from "./NotForMePanel.tsx";
import type { NotForMeChoice } from "../rule-draft.ts";

/** What the owner decided in a row; Undo reopens the item. */
export type RowDecision = "start" | "done" | "dismiss" | "snooze" | "reopen";
/** What a decided line says was decided: a row decision, or Not for me, which also made a rule (`notForMeRule`). */
export type DecidedKind = RowDecision | "not_for_me";

/** Where a row stands, for Start working: whether it is open, and how to open it in place. */
export interface RowPlace {
  open: boolean;
  openRow: () => void;
}

export interface RowActions {
  /** Records a decision; answers whether it was recorded (a failure is already said in a notification). */
  decide: (item: AttentionItemView, decision: RowDecision, until?: string) => Promise<boolean>;
  /** Not for me at one of the item's scopes: makes the Noise rule and closes the item and every open item it matches. */
  notForMe: (item: AttentionItemView, choice: NotForMeChoice, reason: string) => Promise<boolean>;
  /** Start working: the item in progress and the first step for its kind, from the button or the `w` key. */
  start: (item: AttentionItemView, row: RowPlace) => Promise<void>;
  prepareDraft: (item: AttentionItemView) => void;
  /** The owner's explicit choice to replace `draftId`, the item's Draft whose send has an unknown outcome. */
  prepareReplacement: (item: AttentionItemView, draftId: string) => void;
  viewDraft: (draftId: string) => void;
  busy: boolean;
}

interface Clock {
  now: number;
  timeZone: string;
}

/** The kind column: the tinted stamp and the explicit kind word. Colour is never alone: glyph and word carry the type too. */
function Kind({ item }: { item: AttentionItemView }) {
  const type = inboxType(item);
  return (
    <span className={`inbox-kind ${hueClass(type.hue)}`}>
      <TypeIcon icon={type.icon} hue={type.hue} />
      <span className="inbox-kind-word">{type.word}</span>
    </span>
  );
}

/** Where the item points in the Brain or an imported folder, for the evidence view. */
function evidenceRoot(item: AttentionItemView): string {
  return item.connectionId === "vault-data" || !item.connectionId ? "data" : `import:${item.connectionId}`;
}

function Evidence({ item }: { item: AttentionItemView }) {
  const open = useOpenEvidence();
  const label = useId();
  const cited = item.evidence.filter((e) => e.relPath || e.url);
  if (!cited.length) return null;
  return (
    <div className="inbox-evidence">
      <span className="inbox-why-label" id={label}>
        Evidence:
      </span>
      <ul aria-labelledby={label}>
        {cited.map((e, n) => (
          <li key={`${e.relPath ?? e.url}:${n}`}>
            {e.relPath ? (
              <button className="source-chip" onClick={() => open({ root: evidenceRoot(item), relPath: e.relPath!, lines: e.lines, title: item.title })}>
                {e.label}
              </button>
            ) : (
              <a className="source-chip" href={e.url} target="_blank" rel="noopener noreferrer">
                {e.label}
                <Icon name="external" size={13} />
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The snooze times, the same choice wherever Snooze opens them: in place under an open row, or as the row action's
 * popover (`popover`, from `usePopover`), a plain group that Escape or a pointer outside closes.
 */
function SnoozeTimes({ item, actions, id, popover }: { item: AttentionItemView; actions: RowActions; id?: string; popover?: ReturnType<typeof usePopover>["listProps"] }) {
  return (
    <div className="inbox-snooze" id={id} role="group" aria-label={popover ? `Snooze: ${rowText(item).subject}` : "Snooze until"} {...popover}>
      {snoozeChoices(new Date()).map((t) => (
        <button key={t.label} className="small" disabled={actions.busy} onClick={() => actions.decide(item, "snooze", t.iso)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** One of a row's actions as its icon, named by its word and the row's subject ("Done: Add checkout retry"). */
function RowAction({ id, item, ...rest }: { id: RowActionId; item: AttentionItemView; onClick?: () => void; disabled?: boolean; buttonRef?: Ref<HTMLButtonElement>; "aria-expanded"?: boolean; "aria-controls"?: string; className?: string }) {
  const { word, icon } = ROW_ACTIONS[id];
  return <IconAction icon={icon} word={word} label={`${word}: ${rowText(item).subject}`} {...rest} />;
}

/**
 * The decisions under an open row, as icons: Not started while it is in progress, Done, Snooze and Dismiss, or Reopen
 * for an item already decided. Snooze opens its times in place.
 */
function Decisions({ item, actions }: { item: AttentionItemView; actions: RowActions }) {
  const [shown, setShown] = useState<"snooze" | "not-for-me" | null>(null);
  const times = useId();
  const panel = useId();
  const ids = openedActions(item, false).others.filter((id) => id !== "open-source");
  const toggle = (what: "snooze" | "not-for-me") => setShown(shown === what ? null : what);
  return (
    <>
      {ids.map((id) =>
        id === "snooze" ? (
          <RowAction key={id} id={id} item={item} aria-expanded={shown === "snooze"} aria-controls={times} onClick={() => toggle("snooze")} />
        ) : id === "not-for-me" ? (
          <RowAction key={id} id={id} item={item} aria-expanded={shown === "not-for-me"} aria-controls={panel} onClick={() => toggle("not-for-me")} />
        ) : (
          <RowAction key={id} id={id} item={item} disabled={actions.busy} onClick={() => void actions.decide(item, DECISION[id as DecisionAction])} />
        ),
      )}
      {shown === "snooze" && <SnoozeTimes item={item} actions={actions} id={times} />}
      {shown === "not-for-me" && <NotForMePanel item={item} id={panel} busy={actions.busy} onConfirm={(choice, reason) => void actions.notForMe(item, choice, reason)} onCancel={() => setShown(null)} />}
    </>
  );
}

/** The decision each decision action records; Not started is a reopen of an item in progress. */
type DecisionAction = "done" | "dismiss" | "reopen" | "not-started";
const DECISION: Readonly<Record<DecisionAction, RowDecision>> = { done: "done", dismiss: "dismiss", reopen: "reopen", "not-started": "reopen" };

/**
 * The open row: summary, why it is here, evidence, then the main action first and the decisions after it. An item
 * whose last send has an unknown outcome leads with its warning and Check destination, its summary and evidence after.
 */
function Detail({ item, id, actions, draftsOn, clock, row }: { item: AttentionItemView; id: string; actions: RowActions; draftsOn: boolean; clock: Clock; row: RowPlace }) {
  const unconfirmed = unconfirmedDraftId(item);
  const why = rowWhy(item, clock.now, clock.timeZone);
  const canDraft = draftsOn && item.draftable !== null && item.state === "open";
  const context = (
    <>
      {item.summary && <p className="inbox-summary">{item.summary}</p>}
      {why && (
        <p className="inbox-why">
          <span className="inbox-why-label">Why it is here: </span>
          {why}
        </p>
      )}
      <Evidence item={item} />
    </>
  );
  if (unconfirmed)
    return (
      <div className="inbox-detail unconfirmed" id={id}>
        {/* Keyed by the Draft: an open confirmation never carries over to another Draft whose send is unknown. */}
        <DeliveryUnconfirmed key={unconfirmed} item={item} draftId={unconfirmed} sourceName={sourceName(item)} canReplace={canDraft} actions={actions} decisions={<Decisions item={item} actions={actions} />} />
        <div className="inbox-context">{context}</div>
      </div>
    );
  return (
    <div className="inbox-detail" id={id}>
      {context}
      <MeetingPrepDetail item={item} clock={clock} />
      <MainActions item={item} canDraft={canDraft} actions={actions} row={row} />
    </div>
  );
}

/** The service an item comes from, as its source line names it ("GitHub"). */
const sourceName = (item: AttentionItemView) => rowText(item).source.split(" · ")[0]!;

/**
 * The opened row's actions: the main one with its icon and word (View draft, Prepare draft, or Start working), then
 * the item's own link and the decisions as icons.
 */
function MainActions({ item, canDraft, actions, row }: { item: AttentionItemView; canDraft: boolean; actions: RowActions; row: RowPlace }) {
  const { main, others } = openedActions(item, canDraft);
  const draftId = openDraftId(item);
  const run: Partial<Record<RowActionId, () => void>> = {
    "view-draft": () => actions.viewDraft(draftId!),
    "prepare-draft": () => actions.prepareDraft(item),
    start: () => void actions.start(item, row),
    continue: () => void actions.start(item, row),
  };
  return (
    <div className="inbox-actions">
      {main && <IconAction icon={ROW_ACTIONS[main].icon} word={ROW_ACTIONS[main].word} withWord className="primary" disabled={main !== "view-draft" && actions.busy} onClick={run[main]} />}
      {others.includes("open-source") && <OpenInSource item={item} />}
      <Decisions item={item} actions={actions} />
    </div>
  );
}

/** Open in the source, as its icon: a link to the item where it lives, in a new tab, named by its service ("Open in GitHub"). */
function OpenInSource({ item }: { item: AttentionItemView }) {
  const word = `Open in ${sourceName(item)}`;
  return <IconAction href={item.url!} icon={ROW_ACTIONS["open-source"].icon} word={word} label={`${word}: ${rowText(item).subject}`} />;
}

/**
 * A collapsed row's own actions as icons: Start working (Continue once in progress), Snooze, which opens its times,
 * Done, and Not for me, which opens its panel.
 */
function RowQuickActions({ item, actions, row }: { item: AttentionItemView; actions: RowActions; row: RowPlace }) {
  const snooze = usePopover();
  const notForMe = usePopover();
  const ids = lineActions(item);
  if (!ids.length) return null;
  return (
    <div className="inbox-row-actions">
      {ids.map((id) =>
        id === "snooze" ? (
          <RowAction key={id} id={id} item={item} className="inbox-snooze-button" buttonRef={snooze.buttonProps.ref} aria-expanded={snooze.open} aria-controls={snooze.buttonProps["aria-controls"]} onClick={snooze.buttonProps.onClick} />
        ) : id === "done" ? (
          <RowAction key={id} id={id} item={item} className="inbox-done-button" disabled={actions.busy} onClick={() => void actions.decide(item, "done")} />
        ) : id === "not-for-me" ? (
          <RowAction key={id} id={id} item={item} buttonRef={notForMe.buttonProps.ref} aria-expanded={notForMe.open} aria-controls={notForMe.buttonProps["aria-controls"]} onClick={notForMe.buttonProps.onClick} />
        ) : (
          <RowAction key={id} id={id} item={item} className="inbox-start" disabled={actions.busy} onClick={() => void actions.start(item, row)} />
        ),
      )}
      {snooze.open && <SnoozeTimes item={item} actions={actions} popover={snooze.listProps} />}
      {/* Cancel, like every button in a popover, closes it (`usePopover`). */}
      {notForMe.open && <NotForMePanel item={item} busy={actions.busy} popover={notForMe.listProps} onConfirm={(choice, reason) => void actions.notForMe(item, choice, reason)} onCancel={() => undefined} />}
    </div>
  );
}

/** Plain exception labels on the source line: a Draft that stands for the item, a send of unknown outcome, a change since a decision, a hidden state. */
function Labels({ item, clock }: { item: AttentionItemView; clock: Clock }) {
  const draft = draftTag(item.actionStatus);
  return (
    <>
      {draft && <Tag hue="blue">{draft}</Tag>}
      {unconfirmedDraftId(item) && <Tag tone="attention">{DELIVERY_UNCONFIRMED}</Tag>}
      {item.changedSinceDecision && item.state === "open" && <Tag tone="attention">Changed since your decision</Tag>}
      {item.startedAt && item.state === "open" && <Tag tone="outline">In progress</Tag>}
      {item.state === "snoozed" && item.snoozeUntil && <Tag tone="outline">Snoozed until {untilText(item.snoozeUntil, clock.now, clock.timeZone)}</Tag>}
      {item.state === "dismissed" && <Tag tone="outline">{item.notForMeRule ? "Not for me" : "Dismissed"}</Tag>}
    </>
  );
}

/**
 * One Inbox row: kind (stamp and word), the subject with its source line, and the time. The subject is the button
 * that opens the row in place; the whole line is its click target. In For you now the entry's `reason` takes the
 * source line's place; in the Inbox a row whose item is also in For you now carries "Suggested now" (`suggested`).
 */
export function InboxRow({ item, open, onToggle, actions, draftsOn, clock, reason, suggested = false }: { item: AttentionItemView; open: boolean; onToggle: () => void; actions: RowActions; draftsOn: boolean; clock: Clock; reason?: string; suggested?: boolean }) {
  const detail = useId();
  const described = useId();
  const text = rowText(item);
  const time = rowTime(item, clock.now, clock.timeZone);
  const type = inboxType(item);
  useReadPrep(item, open, actions.decide);
  const row: RowPlace = { open, openRow: () => !open && onToggle() };
  return (
    <li className={open ? "inbox-row open" : "inbox-row"} data-inbox-row data-item-id={item.id} data-item-key={item.key} data-type={type.id}>
      <div className="inbox-line">
        <Kind item={item} />
        <div className="inbox-main">
          <button className="inbox-subject" data-row-toggle aria-expanded={open} aria-controls={open ? detail : undefined} aria-describedby={described} onClick={onToggle}>
            {text.subject}
          </button>
          <p className="inbox-source" id={described}>
            <span className="sr-only">{type.word}, </span>
            <span>{reason ?? text.source}</span>
            {suggested && <Tag tone="outline">Suggested now</Tag>}
            <Labels item={item} clock={clock} />
            {reason !== time.text && <span className="sr-only">, {time.label}</span>}
          </p>
        </div>
        {/* An entry whose reason already says it ("Due today") does not say it twice, on screen or to a screen reader. */}
        {reason !== time.text && (
          <time className="inbox-time" dateTime={time.iso} title={time.label}>
            {time.text}
          </time>
        )}
        <RowQuickActions item={item} actions={actions} row={row} />
      </div>
      {open && <Detail item={item} id={detail} actions={actions} draftsOn={draftsOn} clock={clock} row={row} />}
    </li>
  );
}

const DECIDED_WORDS: Readonly<Record<DecidedKind, string>> = { start: "In progress", done: "Done", dismiss: "Dismissed", snooze: "Snoozed", reopen: "Back in the Inbox", not_for_me: "Not for me" };

/**
 * A decided row stays in its place as one line with Undo, so nothing below it moves. Not for me also names the rule
 * it made ("· rule: sender mia@client.example"), which Undo removes.
 */
export function DecidedRow({ item, decision, until, onUndo, busy, clock }: { item: AttentionItemView; decision: DecidedKind; until: string | null; onUndo: (() => void) | null; busy: boolean; clock: Clock }) {
  const type = inboxType(item);
  const when = decision === "snooze" && until ? ` until ${untilText(until, clock.now, clock.timeZone)}` : "";
  const rule = decision === "not_for_me" ? item.notForMeRule?.rule : undefined;
  return (
    <li className="inbox-row decided" data-inbox-row data-item-id={item.id} data-item-key={item.key} data-type={type.id} data-decided={decision}>
      <div className="inbox-line">
        <Kind item={item} />
        <p className="inbox-decided" role="status">
          <strong>
            {DECIDED_WORDS[decision]}
            {when}:
          </strong>{" "}
          <span>{rowText(item).subject}</span>
          {rule && <span className="inbox-decided-rule"> · rule: {rule}</span>}
        </p>
        {onUndo && (
          <button className="small inbox-undo" data-undo onClick={onUndo} disabled={busy}>
            Undo
          </button>
        )}
      </div>
    </li>
  );
}
