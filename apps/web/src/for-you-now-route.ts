import { useEffect, useRef, useState } from "react";
import { DEFAULT_MEETING_PREP_LEAD_MS, ForYouNowSettings, MINUTE_MS } from "@attache/contracts";
import { api } from "./api.ts";
import { REFRESH_DELAY_MS, useLiveEvent, useResource } from "./live.ts";

/** How long the Dashboard waits for `GET /for-you-now` before it draws its own answer instead. */
export const FOR_YOU_NOW_ASK_TIMEOUT_MS = 5_000;

export interface AskWhen {
  /** Adaptive For you now is on: off, nothing is asked and the Dashboard works For you now out itself. */
  enabled: boolean;
  /** The browser's current zone, sent so day-based reasons follow the owner when they travel. */
  timeZone: string;
  /** Home's clock: it moves on the one-minute tick, at meeting boundaries and when the page becomes visible. */
  now: number;
  /** When the Inbox and the Daily Briefing were last read; a new read means the answer may have changed. */
  inboxAnsweredAt: number | null;
  briefingAnsweredAt: number | null;
}

/**
 * What `GET /for-you-now` last answered, unchecked (`forYouNowToDraw` checks it), or null while the feature is off or
 * after an ask that failed or timed out. Asked again whenever Home's clock moves, the Inbox or the Daily Briefing is
 * read again, or For you now's settings change (a lead time saved or reset here, on another Dashboard or pulled from
 * another Machine), and when the live stream reconnects. The previous answer stands while an ask is out, so nothing flickers; an older ask that comes back after
 * a newer one is ignored.
 */
export function useForYouNowAnswer({ enabled, timeZone, now, inboxAnsweredAt, briefingAnsweredAt }: AskWhen): unknown {
  const [answer, setAnswer] = useState<unknown>(null);
  const [changes, setChanges] = useState(0);
  const seq = useRef(0);
  const timer = useRef<number | null>(null);
  useLiveEvent((ev) => {
    if (ev.type !== "for-you-now.changed" && ev.type !== "reconnected") return;
    // A burst of events asks once, as `useResource` does.
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setChanges((n) => n + 1), REFRESH_DELAY_MS);
  });
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    const mine = ++seq.current;
    if (!enabled) {
      setAnswer(null);
      return;
    }
    api<unknown>(`/for-you-now?zone=${encodeURIComponent(timeZone)}`, { signal: AbortSignal.timeout(FOR_YOU_NOW_ASK_TIMEOUT_MS) }).then(
      (body) => mine === seq.current && setAnswer(body),
      // A failed, refused or timed-out ask is handled by drawing the Dashboard's own answer, with no error: the next
      // tick asks again.
      () => mine === seq.current && setAnswer(null),
    );
  }, [enabled, timeZone, now, inboxAnsweredAt, briefingAnsweredAt, changes]);
  return enabled ? answer : null;
}

const LeadTimeAnswer = ForYouNowSettings.pick({ leadTime: true });

/**
 * The meeting prep lead time For you now is drawn with, from what `GET /for-you-now/settings` answered (unchecked):
 * the effective lead time `GET /for-you-now` uses, or the default the Dashboard's own answer uses when there is no
 * answer (the feature is off, or the read failed) or it does not validate.
 */
export function meetingPrepLeadMs(settings: unknown): number {
  const parsed = LeadTimeAnswer.safeParse(settings);
  return parsed.success ? parsed.data.leadTime.minutes * MINUTE_MS : DEFAULT_MEETING_PREP_LEAD_MS;
}

/**
 * The meeting prep lead time Home's clock reads its boundaries at (`meetingPrepLeadMs`), read again when For you now's
 * settings change (a lead time saved or reset here, on another Dashboard or pulled from another Machine). Not read
 * while Adaptive For you now is off.
 */
export function useMeetingPrepLeadMs(enabled: boolean): number {
  const settings = useResource<unknown>(enabled ? "/for-you-now/settings" : null, ["for-you-now.changed", "config.changed"]);
  return meetingPrepLeadMs(enabled ? settings.data : null);
}
