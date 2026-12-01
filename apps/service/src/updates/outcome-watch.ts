/**
 * Watching for what the installer of an Update did (spec #130, "Updater"): the installer writes its outcome into the
 * Machine's state (`install-records.ts`), and whichever service runs then reads it, at its start and every second
 * while only the request is there. An outcome is read into the last Update; a version that failed on this Machine
 * (rolled back, or never switched to) is marked bad (`bad-versions.ts`), so no check offers it again; a rollback raises
 * its one system notification (`rollback-notice.ts`); and the staged release is done with. An installer that has not
 * said anything after 15 minutes is recorded as failed. On Windows the installer can still hold its staged release
 * for a moment after it writes the outcome (issue #152), so removing it is tried again until the installer lets go;
 * those tries remove only the releases that were staged when an outcome was read, never one staged since.
 */
import type { LastUpdateView } from "@attache/contracts";
import type { Logger } from "../core/log.ts";
import type { Clock, TimerHandle } from "../replication/clock.ts";
import { markVersionBad } from "./bad-versions.ts";
import { lastUpdateOf, readInstallRequest, readOutcome, recordOutcome, type OutcomeRecord } from "./install-records.ts";
import { notifyRollbackOnce, type Notify } from "./rollback-notice.ts";
import { listStaged, removeStaged, type StagedRelease } from "./staging.ts";

/** How often a service waiting for the installer's outcome looks for it. */
const OUTCOME_POLL_MS = 1_000;
/** How long an installer may take before the service stops waiting and says it never reported back. */
const OUTCOME_WAIT_MS = 15 * 60_000;
/** How soon a staged release still in use is tried again; each try waits twice as long, up to `CLEAR_RETRY_MAX_MS`. */
const CLEAR_RETRY_FIRST_MS = 1_000;
const CLEAR_RETRY_MAX_MS = 60_000;
/** How long a staged release may stay in use before the log warns, once, that something other than an exiting installer holds it. */
const CLEAR_HELD_WARN_MS = 10 * 60_000;

export interface OutcomeWatchDeps {
  stateDir: string;
  log: Logger;
  clock: Clock;
  /** Raises a desktop notification, for a rolled-back Update. */
  notify: Notify;
  /** The installer said what it did. `bad` is the version that failed on this Machine, or null after a successful Update. */
  settled: (outcome: { lastUpdate: LastUpdateView; bad: string | null }) => void;
  /** The installer is still at work: only its request is there. */
  installing: () => void;
}

/** Staged releases still to remove, and how the tries at it have gone since the first. */
interface Clearing {
  releases: StagedRelease[];
  attempt: number;
  since: number;
  warned: boolean;
}

export class OutcomeWatch {
  private readonly deps: OutcomeWatchDeps;
  private timer: TimerHandle | null = null;
  private clearing: Clearing | null = null;
  /** The next try at removing a staged release still in use. */
  private clearTimer: TimerHandle | null = null;

  constructor(deps: OutcomeWatchDeps) {
    this.deps = deps;
  }

  /**
   * Read the installer's records. With an outcome, the last Update is known and its staged release is done with;
   * with only a request, the installer is still at work, so keep looking until it says or takes too long.
   */
  settle(): void {
    const request = readInstallRequest(this.deps.stateDir);
    const outcome = readOutcome(this.deps.stateDir);
    if (outcome) {
      // Marking is idempotent, so every start does it: one that stopped right after reading the outcome still marks it.
      const bad = outcome.outcome === "updated" ? null : this.markBad(outcome);
      notifyRollbackOnce({ stateDir: this.deps.stateDir, notify: this.deps.notify, now: this.deps.clock.now() }, outcome);
      this.clearStaged(outcome.to);
      this.deps.settled({ lastUpdate: lastUpdateOf(outcome, request), bad });
      return;
    }
    if (!request) return;
    const waited = this.deps.clock.now().getTime() - Date.parse(request.at);
    if (!(waited < OUTCOME_WAIT_MS)) {
      // The installer never said: it was stopped, or it could not run its own runtime. Say so, once, for good.
      recordOutcome(this.deps.stateDir, { outcome: "failed", from: request.from, to: request.to, at: this.deps.clock.now().toISOString(), reason: `The installer for Attache ${request.to} did not report back within ${OUTCOME_WAIT_MS / 60_000} minutes. Look in the logs folder in the Machine's state for the installer's log.` });
      return this.settle();
    }
    this.deps.installing();
    this.watch();
  }

  /** Look for the outcome every second until it is there; a watch already running goes on. */
  watch(): void {
    if (this.timer) return;
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = null;
      try {
        this.settle();
      } catch (e) {
        this.deps.log.warn("could not read the outcome of the Update", { error: (e as Error).message });
        this.watch();
      }
    }, OUTCOME_POLL_MS);
  }

  stop(): void {
    if (this.timer) this.deps.clock.clearTimeout(this.timer);
    this.timer = null;
    this.cancelClearing();
    this.clearing = null;
  }

  /** Never try the version that failed on this Machine again here, while a newer release still is. */
  private markBad(outcome: OutcomeRecord): string {
    const at = Number.isNaN(Date.parse(outcome.at)) ? this.deps.clock.now() : new Date(outcome.at);
    markVersionBad(this.deps.stateDir, { version: outcome.to, reason: outcome.reason ?? "The installer gave no reason.", at });
    return outcome.to;
  }

  /**
   * Remove the releases staged now, `installed` among them; one still in use is tried again until it is gone. A
   * removal already waiting takes these on too, and tries again at once when there are new ones.
   */
  private clearStaged(installed: string): void {
    const found = this.stagedNow(installed);
    const prev = this.clearing;
    const known = prev?.releases ?? [];
    const added = found.filter((r) => !known.some((k) => k.name === r.name && (k.id === r.id || k.id === null || r.id === null)));
    this.clearing = {
      releases: [...known, ...added],
      attempt: prev && !added.length ? prev.attempt : 0,
      since: prev?.since ?? this.deps.clock.now().getTime(),
      warned: prev?.warned ?? false,
    };
    this.cancelClearing();
    this.tryClearing();
  }

  /**
   * The releases staged now. When the staging folder cannot be listed, only the release the installer ran from: it is
   * never staged again, being installed now or marked bad, so removing it by name can never take a later download.
   */
  private stagedNow(installed: string): StagedRelease[] {
    try {
      return listStaged(this.deps.stateDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      this.deps.log.warn("could not list the staged releases; removing only the one the installer ran from", { error: (e as Error).message });
      return [{ name: installed, id: null }];
    }
  }

  /** Try once to remove the releases still to remove, and try again later for the ones still in use. */
  private tryClearing(): void {
    const c = this.clearing;
    if (!c) return;
    const attempt = c.attempt + 1;
    const left = removeStaged(this.deps.stateDir, c.releases);
    const heldMs = this.deps.clock.now().getTime() - c.since;
    if (!left.length) {
      if (attempt > 1) this.deps.log.info("removed the staged release once nothing held it any more", { attempts: attempt, heldMs });
      this.clearing = null;
      return;
    }
    if (attempt === 1) this.deps.log.info("a staged release is still in use; trying again until it is let go", { left });
    const warn = !c.warned && heldMs >= CLEAR_HELD_WARN_MS;
    if (warn) this.deps.log.warn(`a staged release is still in use after ${CLEAR_HELD_WARN_MS / 60_000} minutes; trying again every ${CLEAR_RETRY_MAX_MS / 60_000} minute`, { left, attempts: attempt });
    this.clearing = { releases: left.map(({ name, id }) => ({ name, id })), attempt, since: c.since, warned: c.warned || warn };
    const wait = Math.min(CLEAR_RETRY_FIRST_MS * 2 ** (attempt - 1), CLEAR_RETRY_MAX_MS);
    this.clearTimer = this.deps.clock.setTimeout(() => {
      this.clearTimer = null;
      this.tryClearing();
    }, wait);
  }

  private cancelClearing(): void {
    if (this.clearTimer) this.deps.clock.clearTimeout(this.clearTimer);
    this.clearTimer = null;
  }
}
