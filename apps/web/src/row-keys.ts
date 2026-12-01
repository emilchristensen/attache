/**
 * The keys that act on listed rows, without the keymap that listens for them (`shortcuts.ts`). Moving changes nothing;
 * each decision key's decision has Undo in its row. Not for me never has a key: it makes a rule that keeps a source's
 * items out of Attache, so a slip of the finger must never make one.
 */

/** What a row key asks the listed rows to do. */
export type RowKey = "next" | "previous" | "start" | "done" | "snooze" | "dismiss";

/** Keys that move between rows and open one; they change nothing. */
export const MOVE_KEYS: Readonly<Record<string, RowKey>> = { j: "next", k: "previous" };
/** The Inbox's decision keys, off until switched on. */
export const DECISION_KEYS: Readonly<Record<string, RowKey>> = { w: "start", d: "done", s: "snooze", x: "dismiss" };
