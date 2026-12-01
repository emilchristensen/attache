import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  DEFAULT_LEAD_TIME_MINUTES,
  LEAD_TIME_MAX_MINUTES,
  LEAD_TIME_MIN_MINUTES,
  MINUTE_MS,
  type ClearedInteractionHistory,
  type EffectiveLeadTime,
  type ForYouNowSettings,
} from "@attache/contracts";
import { del, put } from "../api.ts";
import { useResource } from "../live.ts";
import { FieldError, fieldProps, focusField } from "../components/FieldError.tsx";
import { SwitchRow } from "../components/SwitchRow.tsx";
import { Tag } from "../components/Tag.tsx";
import { ErrorState, Link, Loading, useAction } from "../components/ui.tsx";
import { settingsHref } from "../routes.ts";
import { JOIN_WINDOW_MS } from "../heads-up-rules.ts";
import { leadTimeProblem, leadTimeSourceText } from "./lead-time.ts";

const FIELD_ID = "meeting-prep-lead-time";

/**
 * The meeting prep lead time: how long before a meeting its prep comes into For you now, with where that comes from,
 * a minutes field with Save, and Reset. A Preference, so a change follows the owner to every Machine.
 */
function LeadTime({ lead, onChanged }: { lead: EffectiveLeadTime; onChanged: (s: ForYouNowSettings) => void }) {
  const [text, setText] = useState(String(lead.minutes));
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const { busy, run } = useAction();
  // A change saved here, on another Dashboard or on another Machine shows in the field.
  useEffect(() => {
    setText(String(lead.minutes));
    setProblem(null);
  }, [lead.minutes, lead.updatedAt]);
  const save = (e: FormEvent) => {
    e.preventDefault();
    const found = leadTimeProblem(text);
    setProblem(found);
    if (found) return focusField(field.current);
    const minutes = Number(text.trim());
    void run("save", () => put<ForYouNowSettings>("/for-you-now/lead-time", { minutes }).then(onChanged), `Meeting prep now shows ${minutes} minutes before a meeting`);
  };
  const reset = () => void run("reset", () => del<ForYouNowSettings>("/for-you-now/lead-time").then(onChanged), `Meeting prep shows ${DEFAULT_LEAD_TIME_MINUTES} minutes before a meeting again`);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <form className="field-group lead-time" onSubmit={save} noValidate>
      <div className="lead-time-head">
        <label className="field" htmlFor={FIELD_ID}>
          Meeting prep lead time (minutes)
        </label>
        <span data-lead-time-source={lead.source}>
          <Tag tone="outline">{leadTimeSourceText(lead, timeZone)}</Tag>
        </span>
      </div>
      <div className="lead-time-row">
        <input
          id={FIELD_ID}
          ref={field}
          type="number"
          inputMode="numeric"
          min={LEAD_TIME_MIN_MINUTES}
          max={LEAD_TIME_MAX_MINUTES}
          step={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (problem) setProblem(leadTimeProblem(e.target.value));
          }}
          {...fieldProps(`${FIELD_ID}-error`, problem, `${FIELD_ID}-help`)}
        />
        <button type="submit" className="primary" disabled={busy !== null}>
          Save lead time
        </button>
        <button type="button" disabled={busy !== null || lead.source === "default"} onClick={reset}>
          Reset
        </button>
      </div>
      <FieldError id={`${FIELD_ID}-error`} message={problem} />
      <span className="help" id={`${FIELD_ID}-help`}>
        How long before a meeting its prep comes into For you now, on every Machine. Join in Your day stays at {JOIN_WINDOW_MS / MINUTE_MS} minutes.
      </span>
    </form>
  );
}

/** Clear history's confirmation, in place: what goes and what stays, with Clear history and Cancel (or Escape). */
function ClearHistoryConfirm({ clear, onCancel, busy }: { clear: () => void; onCancel: () => void; busy: boolean }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div
      className="state error small"
      role="alertdialog"
      aria-labelledby="clear-history-title"
      aria-describedby="clear-history-desc"
      data-clear-history-confirm
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <strong id="clear-history-title">Clear this Machine’s history?</strong>
      <span id="clear-history-desc">Attache deletes what it recorded here about the Heads-ups you saw, opened and decided on. Your meeting prep lead time stays as it is.</span>
      <div className="row">
        <button ref={first} className="danger" disabled={busy} onClick={clear}>
          Clear history
        </button>
        <button className="ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * The Learn my timing switch and Clear history, both for this Machine only: what Attache notes about how the owner
 * uses For you now, and the way to delete it.
 */
function LearnMyTiming({ learning, onChanged, reload }: { learning: boolean; onChanged: (s: ForYouNowSettings) => void; reload: () => void }) {
  const { busy, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  const toggle = (on: boolean) =>
    void run("learning", () => put<ForYouNowSettings>("/for-you-now/learning", { on }).then(onChanged), on ? "Attache learns your timing on this Machine" : "Attache records nothing on this Machine");
  const closeConfirm = () => {
    setConfirming(false);
    // Back to the button that opened it, once it is drawn again.
    requestAnimationFrame(() => clearButton.current?.focus());
  };
  const clear = () =>
    void run(
      "clear",
      () =>
        del<ClearedInteractionHistory>("/for-you-now/interactions").then(() => {
          closeConfirm();
          reload();
        }),
      "History cleared on this Machine",
    );
  return (
    <>
      <SwitchRow
        id="for-you-now-learning"
        label="Learn my timing"
        description={
          learning
            ? "Keeps a private record, on this Machine only, of the Heads-ups you see, open and act on, so Attache can offer a meeting prep lead time that fits you. Records older than 90 days are deleted."
            : "Records nothing on this Machine. Your meeting prep lead time stays as it is."
        }
        checked={learning}
        disabled={busy !== null}
        onChange={toggle}
        data={{ "data-learn-my-timing": "" }}
      />
      {confirming ? (
        <ClearHistoryConfirm clear={clear} onCancel={closeConfirm} busy={busy !== null} />
      ) : (
        <div className="row">
          <button ref={clearButton} disabled={busy !== null} onClick={() => setConfirming(true)}>
            Clear history
          </button>
          <span className="small muted">Deletes what this Machine recorded. Your lead time stays.</span>
        </div>
      )}
    </>
  );
}

/**
 * Settings' For you now part, in Schedules and notifications: the meeting prep lead time first, then the Learn my
 * timing switch and Clear history. Its routes answer only while Adaptive For you now is on, so while it is off the part
 * asks nothing and says where to turn it on.
 */
export function ForYouNowSettingsPart({ adaptiveOn }: { adaptiveOn: boolean }) {
  const settings = useResource<ForYouNowSettings>(adaptiveOn ? "/for-you-now/settings" : null, ["for-you-now.changed", "config.changed"]);
  return (
    <section className="card stack" aria-labelledby="for-you-now-settings-title" data-for-you-now-settings>
      <h3 id="for-you-now-settings-title">For you now</h3>
      {adaptiveOn ? (
        <>
          <p className="small muted">When meeting prep reaches For you now on Home, and what Attache notes about how you use it.</p>
          {settings.loading && !settings.data && !settings.error && <Loading lines={2} />}
          <ErrorState error={settings.error} retry={settings.reload} />
          {settings.data && (
            <>
              <LeadTime lead={settings.data.leadTime} onChanged={settings.setData} />
              <LearnMyTiming learning={settings.data.learning} onChanged={settings.setData} reload={settings.reload} />
            </>
          )}
        </>
      ) : (
        <p className="small muted">
          Adaptive For you now is off, so meeting prep comes {DEFAULT_LEAD_TIME_MINUTES} minutes before a meeting. <Link to={settingsHref("features")} className="lead-time-turn-on">
            Turn it on in Features
          </Link>
        </p>
      )}
    </section>
  );
}
