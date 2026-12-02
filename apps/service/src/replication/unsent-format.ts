import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { writeFileWhole } from "../platform/replace-file.ts";
import { ACTIVE_WITHIN_MS, readsOf } from "./brain-format.ts";
import type { MachineRecord } from "./machine-records.ts";

/**
 * Files of a Brain format written while Replication was off (ADR 0008).
 *
 * With Replication off, this Machine's copy is the only Brain, so its release alone decides what it may write. When
 * Replication is switched on again, other Machines may still run a release that cannot read what was written. This
 * Machine-local record (in `.attache/`, which Replication ignores) remembers the newest format written meanwhile, so
 * nothing is pushed until the Brain is in that format, which happens only once every active Machine reads it.
 */
export const UNSENT_FORMAT_FILE = ".attache/brain-format-written-offline.json";

const UnsentFormat = z.object({ format: z.int().min(1), at: z.iso.datetime() }).loose();

/** The newest Brain format written while Replication was off; null when there is none, or the record cannot be read. */
export function readUnsentFormat(root: string): number | null {
  const abs = join(root, UNSENT_FORMAT_FILE);
  if (!existsSync(abs)) return null;
  try {
    const parsed = UnsentFormat.safeParse(JSON.parse(readFileSync(abs, "utf8")));
    return parsed.success ? parsed.data.format : null;
  } catch {
    return null;
  }
}

export function writeUnsentFormat(root: string, format: number, at: Date): void {
  const abs = join(root, UNSENT_FORMAT_FILE);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileWhole(abs, `${JSON.stringify({ format, at: at.toISOString() }, null, 2)}\n`);
}

export function forgetUnsentFormat(root: string): void {
  rmSync(join(root, UNSENT_FORMAT_FILE), { force: true });
}

/** The other Machines heard from in the last 30 days whose release cannot read `format`, by name. */
export function machinesNotReading(records: readonly MachineRecord[], format: number, now: Date, self: string): string[] {
  return records.filter((r) => r.id !== self && now.getTime() - Date.parse(r.updatedAt) <= ACTIVE_WITHIN_MS && readsOf(r) < format).map((r) => r.name);
}

/** Why Replication sends nothing yet, naming the Machines to update. */
export function unsentFormatCause(names: readonly string[]): string {
  const who = names.length ? names.join(", ") : "your other Machines";
  return `This Machine wrote rules while Replication was off, and ${who} cannot read them yet, so nothing is sent. Update Attache on ${who}; Replication sends everything once ${names.length === 1 ? "it reads" : "they read"} them. Saves carry on here.`;
}
