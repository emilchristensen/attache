import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Rule } from "@attache/contracts";
import type { Logger } from "../core/log.ts";
import { readRuleNote, RULES_DIR, type RuleNoteReading } from "./rule-note.ts";

export interface RuleSetDeps {
  dataRoot: () => string | null;
  log: Logger;
  /** The rule set changed: a rule was added, edited or removed, here or on another Machine. */
  onChange: () => void;
}

/**
 * The rules in force on this Machine, read from the Rules area of the Brain.
 *
 * Read on first use and again whenever the index changes (`reload`), which covers
 * a rule written here, a note edited by hand and a note another Machine's
 * Replication brought (`Replication.onPulled` re-indexes it). Each rule note is
 * read whole; a note that does not parse is kept as a reading with its warning
 * and applies nothing.
 */
export class RuleSet {
  private readonly deps: RuleSetDeps;
  private readings: RuleNoteReading[] | null = null;
  /** The text of every rule note as last read, so an unchanged folder is not reported again. */
  private texts = new Map<string, string>();

  constructor(deps: RuleSetDeps) {
    this.deps = deps;
  }

  /** Every rule note, parsed or not, in path order. */
  notes(): readonly RuleNoteReading[] {
    if (!this.readings) this.reload();
    return this.readings ?? [];
  }

  /** The rules that apply: every rule note that parses. */
  rules(): readonly Rule[] {
    return this.notes().flatMap((n) => (n.rule ? [n.rule] : []));
  }

  /** Read the Rules area again; tells `onChange` when any rule note was added, changed or removed. */
  reload(): void {
    const texts = this.readFolder();
    const changed = texts.size !== this.texts.size || [...texts].some(([rel, text]) => this.texts.get(rel) !== text);
    if (!changed && this.readings) return;
    this.texts = texts;
    this.readings = [...texts].map(([rel, text]) => readRuleNote(rel, text));
    for (const n of this.readings) for (const w of n.warnings) this.deps.log.warn("a rule note is not applied", { path: n.relPath, warning: w.message });
    if (changed) this.deps.onChange();
  }

  private readFolder(): Map<string, string> {
    const root = this.deps.dataRoot();
    const out = new Map<string, string>();
    if (!root) return out;
    const dir = join(root, RULES_DIR);
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".md") && !f.startsWith(".")).sort()) {
      const rel = `${RULES_DIR}/${name}`;
      try {
        out.set(rel, readFileSync(join(dir, name), "utf8"));
      } catch (e) {
        // A note removed or locked between the listing and the read is read again at the next index change.
        this.deps.log.warn("could not read a rule note", { path: rel, error: (e as Error).message });
      }
    }
    return out;
  }
}
