import { useEffect, useRef, useState, type FormEvent } from "react";
import { DEFAULT_LEAD_TIME_MINUTES, LEAD_TIME_MAX_MINUTES, LEAD_TIME_MIN_MINUTES, MINUTE_MS, type EffectiveLeadTime, type ForYouNowSettings } from "@attache/contracts";
import { del, put, type ApiError } from "../api.ts";
import { useResource } from "../live.ts";
import { FieldError, fieldProps, focusField } from "../components/FieldError.tsx";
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

/** Settings' For you now part, in Schedules and notifications. Its routes answer only while Adaptive For you now is on. */
export function ForYouNowSettingsPart() {
  const settings = useResource<ForYouNowSettings>("/for-you-now/settings", ["for-you-now.changed", "config.changed"]);
  const off = (settings.error as ApiError | null)?.code === "feature_disabled";
  return (
    <section className="card stack" aria-labelledby="for-you-now-settings-title" data-for-you-now-settings>
      <h3 id="for-you-now-settings-title">For you now</h3>
      {settings.loading && !settings.data && !settings.error && <Loading lines={2} />}
      {off ? (
        <p className="small muted">
          Adaptive For you now is off, so meeting prep comes {DEFAULT_LEAD_TIME_MINUTES} minutes before a meeting. <Link to={settingsHref("features")} className="lead-time-turn-on">
            Turn it on in Features
          </Link>
        </p>
      ) : (
        <ErrorState error={settings.error} retry={settings.reload} />
      )}
      {settings.data && !off && <LeadTime lead={settings.data.leadTime} onChanged={settings.setData} />}
    </section>
  );
}
