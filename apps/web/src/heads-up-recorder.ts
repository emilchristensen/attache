import type { HeadsUpInteractionInput } from "@attache/contracts";

type Occurrence = Pick<HeadsUpInteractionInput, "occurrenceId" | "itemKey" | "reason">;

/** One Heads-up occurrence as For you now draws it: what the history needs to know about the entry. */
export type RecordedEntry = Occurrence & {
  /** When the reason ends by itself, or null when only a decision ends it. */
  endsAt: string | null;
};

/** A client event of `HeadsUpInteractionInput` with the fields its kind carries made required. */
type Sent<E extends HeadsUpInteractionInput["event"], Carries extends "endsAt" | "visibleMs" = never> = Occurrence &
  Pick<HeadsUpInteractionInput, "at"> & { event: E } & Required<Pick<HeadsUpInteractionInput, Carries>>;

/** An event for `POST /for-you-now/interactions`. */
export type ClientInteraction = Sent<"shown", "endsAt"> | Sent<"visible", "visibleMs"> | Sent<"opened">;

/**
 * What For you now tells the service about its entries during one page view, worked out without a browser: each
 * occurrence shown once, the time each entry was on screen while the page was visible (sent when the entry leaves
 * the list or the page hides), and each entry opened in place. The caller sends what `take` returns.
 */
export class HeadsUpRecorder {
  private readonly now: () => number;
  private visible: boolean;
  /** Every occurrence already said to be shown in this page view. */
  private readonly shownIds = new Set<string>();
  /** The entries drawn now, by occurrence. */
  private drawn = new Map<string, RecordedEntry>();
  /** Drawn entries on screen now. */
  private readonly onScreen = new Set<string>();
  /** When each counting stretch began, for entries counting now. */
  private readonly since = new Map<string, number>();
  /** Time counted and not yet sent, per occurrence. */
  private readonly counted = new Map<string, number>();
  private queue: ClientInteraction[] = [];

  constructor(now: () => number, pageVisible: boolean) {
    this.now = now;
    this.visible = pageVisible;
  }

  /** The list was drawn with these entries. */
  draw(entries: readonly RecordedEntry[]): void {
    const next = new Map(entries.map((e) => [e.occurrenceId, e]));
    for (const [id, entry] of this.drawn) if (!next.has(id)) this.leave(entry);
    this.drawn = next;
    const at = this.at();
    for (const e of entries) {
      if (this.shownIds.has(e.occurrenceId)) continue;
      this.shownIds.add(e.occurrenceId);
      this.queue.push({ occurrenceId: e.occurrenceId, itemKey: e.itemKey, reason: e.reason, event: "shown", at, endsAt: e.endsAt });
    }
    for (const id of this.drawn.keys()) this.restart(id);
  }

  /** An entry came on screen, or went off it. */
  screen(occurrenceId: string, on: boolean): void {
    if (on) this.onScreen.add(occurrenceId);
    else {
      this.stop(occurrenceId);
      this.onScreen.delete(occurrenceId);
    }
    this.restart(occurrenceId);
  }

  /** The page became visible, or hid: hiding sends every entry's time so far. */
  page(visible: boolean): void {
    if (!visible) {
      for (const entry of this.drawn.values()) this.sendCounted(entry);
    }
    this.visible = visible;
    for (const id of this.drawn.keys()) this.restart(id);
  }

  /** An entry opened in place. */
  opened(entry: RecordedEntry): void {
    this.queue.push({ occurrenceId: entry.occurrenceId, itemKey: entry.itemKey, reason: entry.reason, event: "opened", at: this.at() });
  }

  /** The events to send now; each is returned once. */
  take(): ClientInteraction[] {
    const out = this.queue;
    this.queue = [];
    return out;
  }

  private at(): string {
    return new Date(this.now()).toISOString();
  }

  private leave(entry: RecordedEntry): void {
    this.sendCounted(entry);
    this.onScreen.delete(entry.occurrenceId);
  }

  /** Close the entry's counting stretch and queue the time counted, if any. */
  private sendCounted(entry: RecordedEntry): void {
    this.stop(entry.occurrenceId);
    const ms = Math.round(this.counted.get(entry.occurrenceId) ?? 0);
    this.counted.delete(entry.occurrenceId);
    if (ms > 0) this.queue.push({ occurrenceId: entry.occurrenceId, itemKey: entry.itemKey, reason: entry.reason, event: "visible", at: this.at(), visibleMs: ms });
  }

  private stop(id: string): void {
    const began = this.since.get(id);
    if (began === undefined) return;
    this.since.delete(id);
    this.counted.set(id, (this.counted.get(id) ?? 0) + Math.max(0, this.now() - began));
  }

  /** Start counting an entry that is drawn, on screen and on a visible page, unless it already counts. */
  private restart(id: string): void {
    const counts = this.visible && this.drawn.has(id) && this.onScreen.has(id);
    if (!counts) this.stop(id);
    else if (!this.since.has(id)) this.since.set(id, this.now());
  }
}
