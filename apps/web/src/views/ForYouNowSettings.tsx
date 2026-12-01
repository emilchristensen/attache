import { useEffect, useRef, useState } from "react";
import type { ClearedInteractionHistory, ForYouNowSettings } from "@attache/contracts";
import { del, put } from "../api.ts";
import { useResource } from "../live.ts";
import { SwitchRow } from "../components/SwitchRow.tsx";
import { ErrorState, Loading, useAction } from "../components/ui.tsx";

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
 * For you now's part of Schedules and notifications, shown while Adaptive For you now is on: the Learn my timing
 * switch and Clear history, both for this Machine only. The meeting prep lead time comes first in this part (#116).
 */
export function ForYouNowSettingsPart() {
  const settings = useResource<ForYouNowSettings>("/for-you-now/settings", ["for-you-now.changed", "config.changed"]);
  const { busy, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  const toggle = (on: boolean) => void run("learning", () => put("/for-you-now/learning", { on }).then(settings.reload), on ? "Attache learns your timing on this Machine" : "Attache records nothing on this Machine");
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
          settings.reload();
        }),
      "History cleared on this Machine",
    );
  const learning = settings.data?.learning;
  return (
    <section className="card stack" aria-labelledby="for-you-now-settings-title" data-for-you-now-settings>
      <h3 id="for-you-now-settings-title">For you now</h3>
      <p className="small muted">When meeting prep reaches For you now on Home, and what Attache notes about how you use it.</p>
      {settings.loading && !settings.data && <Loading lines={2} />}
      <ErrorState error={settings.error} retry={settings.reload} />
      {learning !== undefined && (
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
      )}
    </section>
  );
}
