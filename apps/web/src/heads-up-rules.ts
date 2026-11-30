/**
 * Home's fixed time rules in the Dashboard, as named constants, shared by Your day (`your-day.ts`), meeting prep
 * opened in place (`views/MeetingPrepDetail.tsx`), The Daily Briefing and Home's clock (`heads-up-clock.ts`), so one
 * rule has one value everywhere. For you now's own rules and limits live with it in the shared contracts
 * (`packages/contracts/src/for-you-now.ts`).
 */
import { HOUR_MS, MINUTE_MS } from "@attache/contracts";

/** How long an away summary or a briefing the owner asked for stays above the Daily Briefing, from when it was made. */
export const REQUESTED_BRIEFING_STAYS_MS = 4 * HOUR_MS;
/** How often Home's clock reads the time again; it is also read again when the page becomes visible. */
export const HEADS_UP_TICK_MS = MINUTE_MS;
/**
 * Join shows for a meeting with a call link from this long before it starts until its scheduled end. Its own value:
 * the meeting prep lead time in For you now can change, and Join stays where the owner expects it.
 */
export const JOIN_WINDOW_MS = 15 * MINUTE_MS;

/** Whether Join shows for a meeting from `start` to `end` (instants) at `now`. */
export const joinOpen = (start: number, end: number, now: number): boolean => now >= start - JOIN_WINDOW_MS && now < end;
