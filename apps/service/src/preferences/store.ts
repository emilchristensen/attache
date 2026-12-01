import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { Logger } from "../core/log.ts";
import { replaceWith } from "../platform/replace-file.ts";

/**
 * Preferences (ADR 0005): the owner's choices about how Attache behaves, kept in the Brain so they follow the owner
 * to every Machine. Each is one file, `preferences/<name>.json`, holding one line of JSON: a change both Machines made
 * then conflicts as a whole and reaches `preferenceMergeRule`, which keeps the later save whole. A Preference is not
 * the Brain: it is written outside `MemoryStore`, so it makes no change-log row, never shows in Recent saves and
 * cannot be reverted there, and the indexer skips the folder.
 */
export const PREFERENCES_DIR = "preferences";

/** What every Preference carries, so the merge rule can pick the later save on every Machine alike. */
export const PreferenceStamp = z.object({
  /** When it was saved, by the saving Machine's clock (ISO 8601). */
  updatedAt: z.iso.datetime(),
  /** The id of the Machine that saved it; a tie in `updatedAt` goes to the id that sorts last. */
  machine: z.string().min(1),
});
export type PreferenceStamp = z.infer<typeof PreferenceStamp>;

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function preferencePath(name: string): string {
  if (!NAME.test(name)) throw new Error(`Not a Preference name: ${name}`);
  return `${PREFERENCES_DIR}/${name}.json`;
}

/** Whether `rel` (a Brain-relative path with forward slashes) is a Preference file. */
export function isPreferencePath(rel: string): boolean {
  return /^preferences\/[^/]+\.json$/.test(rel);
}

export interface PreferenceStoreDeps {
  /** The open data folder, or null before setup. */
  dataRoot: () => string | null;
  now: () => Date;
  machine: () => { id: string };
  log: Logger;
  /** Attache wrote or deleted a Preference: Replication commits it. */
  onWrite: () => void;
}

/** Saving or resetting a Preference needs a data folder to keep it in. */
export class NoDataFolderError extends Error {
  constructor() {
    super("Choose a data folder first.");
  }
}

/** Reads, saves and resets Preferences in the open data folder. */
export class PreferenceStore {
  private readonly deps: PreferenceStoreDeps;

  constructor(deps: PreferenceStoreDeps) {
    this.deps = deps;
  }

  /**
   * The saved Preference, or null when there is none (the caller's default applies). A file that does not parse,
   * which another Machine or a hand edit may have left, also reads as null and is logged, never repaired.
   */
  read<T extends object>(name: string, schema: z.ZodType<T>): (T & PreferenceStamp) | null {
    const root = this.deps.dataRoot();
    if (!root) return null;
    const rel = preferencePath(name);
    const abs = join(root, rel);
    if (!existsSync(abs)) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(abs, "utf8"));
    } catch (e) {
      this.deps.log.warn("preference unreadable; using the default", { path: rel, error: (e as Error).message });
      return null;
    }
    const stamp = PreferenceStamp.safeParse(raw);
    const value = schema.safeParse(raw);
    if (!stamp.success || !value.success) {
      this.deps.log.warn("preference does not match its shape; using the default", { path: rel });
      return null;
    }
    return { ...value.data, ...stamp.data };
  }

  /** Save `value` whole, stamped with the time and this Machine, replacing whatever was there. */
  write<T extends object>(name: string, value: T): T & PreferenceStamp {
    const root = this.deps.dataRoot();
    if (!root) throw new NoDataFolderError();
    const record = { ...value, updatedAt: this.deps.now().toISOString(), machine: this.deps.machine().id };
    const abs = join(root, preferencePath(name));
    mkdirSync(dirname(abs), { recursive: true });
    // Written beside the target and renamed over it, so git never sees half a file; `.*.tmp` is in the Brain's .gitignore.
    const tmp = join(dirname(abs), `.${randomUUID()}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(record)}\n`);
    replaceWith(tmp, abs);
    this.deps.onWrite();
    return record;
  }

  /** Reset: delete the file, so the default applies again. Resetting a Preference that has no file changes nothing. */
  remove(name: string): void {
    const root = this.deps.dataRoot();
    if (!root) throw new NoDataFolderError();
    const abs = join(root, preferencePath(name));
    if (!existsSync(abs)) return;
    rmSync(abs, { force: true });
    this.deps.onWrite();
  }
}
