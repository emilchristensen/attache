import type { Clock, TimerHandle } from "./replication/clock.ts";

/** How often housekeeping runs at the latest: stale drafts expire and snoozes end within this long of their time. */
export const HOUSEKEEPING_EVERY_MS = 30_000;

export interface HousekeepingDeps {
  clock: Clock;
  /** What housekeeping does, each step guarding its own failures. */
  run: () => void;
  /** Ends sooner than half a minute away that housekeeping must run at: an approval or a meeting ending. */
  nextEnds: () => ReadonlyArray<Date | null>;
}

/**
 * Housekeeping on the service's clock: at most every half minute, and at the moment an approval or a meeting ends,
 * so an approval goes back to needing approval, and a meeting's prep item leaves the Inbox, on time. Stopped with the
 * service, so it never touches a closed database.
 */
export class Housekeeping {
  private readonly d: HousekeepingDeps;
  private timer: TimerHandle | null = null;
  /** When the armed run happens (ms since the epoch). */
  private at = 0;

  constructor(deps: HousekeepingDeps) {
    this.d = deps;
  }

  start(): void {
    this.schedule();
  }

  stop(): void {
    if (this.timer) this.d.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  /** The Inbox changed: a refresh or another Machine's record can bring a meeting that ends before the armed run. */
  inboxChanged(): void {
    if (this.timer && this.d.clock.now().getTime() + this.untilNext() < this.at) this.schedule();
  }

  private schedule(): void {
    if (this.timer) this.d.clock.clearTimeout(this.timer);
    const wait = this.untilNext();
    this.at = this.d.clock.now().getTime() + wait;
    this.timer = this.d.clock.setTimeout(() => {
      try {
        this.d.run();
      } finally {
        this.schedule();
      }
    }, wait);
  }

  private untilNext(): number {
    const now = this.d.clock.now().getTime();
    const ends = this.d.nextEnds().filter((d): d is Date => d !== null).map((d) => Math.max(0, d.getTime() - now));
    return Math.min(HOUSEKEEPING_EVERY_MS, ...ends);
  }
}
