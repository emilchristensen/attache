import { useResource } from "./live.ts";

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
 * another Machine), and when the live stream reconnects. The previous answer stands while an ask is out, so nothing
 * flickers; an older ask that comes back after a newer one is ignored (`useResource`).
 */
export function useForYouNowAnswer({ enabled, timeZone, now, inboxAnsweredAt, briefingAnsweredAt }: AskWhen): unknown {
  const asked = useResource<unknown>(enabled ? `/for-you-now?zone=${encodeURIComponent(timeZone)}` : null, ["for-you-now.changed"], {
    askAgainWhen: [now, inboxAnsweredAt, briefingAnsweredAt],
    timeoutMs: FOR_YOU_NOW_ASK_TIMEOUT_MS,
  });
  // A failed, refused or timed-out ask is handled by drawing the Dashboard's own answer, with no error: the next tick
  // asks again.
  return enabled && !asked.error ? asked.data : null;
}
