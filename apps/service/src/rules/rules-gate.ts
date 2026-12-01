/**
 * Whether this Machine may write rules now, and where every writer of one says it did (ADR 0008, ADR 0009). Rule
 * notes and the `not_for_me` decision are Brain format 2: they may be written only while a data folder is open and the
 * Brain format lets this Machine write them. A write with Replication off is recorded, so switching Replication on
 * again sends nothing older Machines cannot read (`replication/unsent-format.ts`).
 */
export interface RulesGate {
  writable(): boolean;
  /** A rule note or a `not_for_me` decision was just written. */
  wrote(): void;
}
