import { describe, expect, it } from "vitest";
import type { LastUpdateView, ReplicationView, UpdatesStatus, UpdatesView } from "@attache/contracts";
import { UPDATED_LINE_MS, updateLine, type UpdateLine } from "../src/update-line.ts";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const HOUR = 60 * 60_000;
const UPDATE = { version: "0.7.0", channel: "stable" as const, publishedAt: "2026-11-25T09:00:00Z", notes: "## 0.7.0\n\nWhat changed.\n" };
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const updated = (at: string): LastUpdateView => ({ outcome: "updated", from: "0.6.1", to: "0.7.0", at, notes: "### Fixed\n\n- Faster search.\n" });
const rolledBack = (at: string): LastUpdateView => ({ outcome: "rolled_back", from: "0.6.1", to: "0.7.0", at, reason: "Attache 0.7.0 did not answer within 30 seconds.", database: "restored", backup: null });
const failed = (at: string): LastUpdateView => ({ outcome: "failed", from: "0.6.1", to: "0.7.0", at, reason: "The download was refused." });

function view(status: UpdatesStatus, extra: Partial<UpdatesView> = {}): UpdatesView {
  return { version: "0.6.1", channel: "stable", mode: "automatic", status, reason: null, update: null, jobs: null, lastCheckedAt: null, lastUpdate: null, ...extra };
}

/** Replication paused because the Brain is in a format this Machine's Attache cannot read (ADR 0008). */
const PAUSED: ReplicationView = {
  status: "paused",
  remote: "owner/brain",
  cause: "The Brain is in Brain format 2, and this Machine's Attache reads Brain format 1 at most. Update this Machine to keep replicating; saves carry on here and are sent once it is updated.",
  lastCheckedAt: ago(0),
  lastPushedAt: ago(HOUR),
  upToDateAt: ago(HOUR),
  pause: { reason: "newer_brain_format", brainFormat: 2, readsBrainFormat: 1 },
};
const REPLICATING: ReplicationView = { ...PAUSED, status: "up_to_date", cause: null, pause: null };

/** The line as the owner reads it: its words, then its action's label, as the spec writes them. */
function read(line: UpdateLine | null): string | null {
  if (!line) return null;
  return line.action ? `${line.text} · ${line.action.label}` : line.text;
}

describe("updateLine: which line shows under the masthead, in the spec's words", () => {
  const cases: ReadonlyArray<[name: string, v: UpdatesView | null, shown: string | null]> = [
    ["nothing known yet", null, null],
    ["up to date, no Update ever", view("up_to_date"), null],
    ["updated a moment ago", view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(0)) }), "Attache updated from 0.6.1 to 0.7.0 · What changed"],
    ["updated 23 hours ago", view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(23 * HOUR)) }), "Attache updated from 0.6.1 to 0.7.0 · What changed"],
    ["updated exactly one day ago: gone", view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(UPDATED_LINE_MS)) }), null],
    ["updated two days ago", view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(48 * HOUR)) }), null],
    ["updated, while Updates are Off", view("off", { mode: "off", version: "0.7.0", lastUpdate: updated(ago(HOUR)) }), "Attache updated from 0.6.1 to 0.7.0 · What changed"],
    ["ready in Ask first", view("ready", { mode: "ask_first", update: UPDATE }), "Attache 0.7.0 is ready to install · Install"],
    ["waiting for 1 Job", view("waiting_for_jobs", { update: UPDATE, jobs: 1 }), "Attache 0.7.0 is waiting for 1 Job to finish · Restart now"],
    ["waiting for 2 Jobs", view("waiting_for_jobs", { update: UPDATE, jobs: 2 }), "Attache 0.7.0 is waiting for 2 Jobs to finish · Restart now"],
    ["installing", view("installing", { update: UPDATE }), "Installing Attache 0.7.0"],
    ["rolled back an hour ago", view("up_to_date", { lastUpdate: rolledBack(ago(HOUR)) }), "The Update to 0.7.0 failed, so Attache went back to 0.6.1 · Details"],
    ["rolled back two days ago", view("up_to_date", { lastUpdate: rolledBack(ago(48 * HOUR)) }), null],
    // An installer that changed nothing is told in Settings only: the Machine runs as it did.
    ["an Update that did not install", view("up_to_date", { lastUpdate: failed(ago(HOUR)) }), null],
    // Found by a report-only check: nothing waits for the owner yet, and Settings offers Install now.
    ["available after a report-only check", view("available", { update: UPDATE }), null],
    ["downloading", view("downloading", { update: UPDATE }), null],
    ["a failed check", view("check_failed", { reason: "The release server did not answer." }), null],
    ["unavailable", view("unavailable", { reason: "Attache runs from a source checkout here." }), null],
  ];
  it.each(cases)("%s", (_name, v, shown) => {
    expect(read(updateLine({ updates: v, now: NOW }))).toBe(shown);
  });
});

describe("updateLine: what waits for the owner now comes before news of the last Update", () => {
  const cases: ReadonlyArray<[name: string, v: UpdatesView, shown: string]> = [
    ["ready, after an Update yesterday", view("ready", { mode: "ask_first", version: "0.7.0", update: { ...UPDATE, version: "0.7.1" }, lastUpdate: updated(ago(HOUR)) }), "Attache 0.7.1 is ready to install · Install"],
    ["waiting for Jobs, after a rollback", view("waiting_for_jobs", { update: { ...UPDATE, version: "0.7.1" }, jobs: 2, lastUpdate: rolledBack(ago(HOUR)) }), "Attache 0.7.1 is waiting for 2 Jobs to finish · Restart now"],
    // A service that restarted while the installer runs knows no manifest.
    ["installing, the version not known", view("installing"), "Installing an Update"],
    ["installing, after a rollback", view("installing", { update: { ...UPDATE, version: "0.7.1" }, lastUpdate: rolledBack(ago(HOUR)) }), "Installing Attache 0.7.1"],
  ];
  it.each(cases)("%s", (_name, v, shown) => {
    expect(read(updateLine({ updates: v, now: NOW }))).toBe(shown);
  });
});

describe("updateLine: what each line carries", () => {
  it("What changed carries the release notes from the signed manifest, and the version they belong to", () => {
    const line = updateLine({ updates: view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(HOUR)) }), now: NOW });
    expect(line).toMatchObject({ state: "updated", tone: "plain", action: { kind: "what_changed", version: "0.7.0", notes: "### Fixed\n\n- Faster search.\n" } });
  });
  it("a rollback reads as a failure; every other line as plain news", () => {
    expect(updateLine({ updates: view("up_to_date", { lastUpdate: rolledBack(ago(HOUR)) }), now: NOW })).toMatchObject({ state: "rolled_back", tone: "danger", action: { kind: "details" } });
    expect(updateLine({ updates: view("ready", { update: UPDATE }), now: NOW })).toMatchObject({ state: "ready", tone: "plain", action: { kind: "install" } });
    expect(updateLine({ updates: view("waiting_for_jobs", { update: UPDATE, jobs: 1 }), now: NOW })).toMatchObject({ state: "waiting_for_jobs", tone: "plain", action: { kind: "restart" } });
    expect(updateLine({ updates: view("installing", { update: UPDATE }), now: NOW })).toMatchObject({ state: "installing", tone: "plain", action: null });
  });
  it("a line's key changes only when what it says does, so a refresh is not read out again", () => {
    const a = updateLine({ updates: view("waiting_for_jobs", { update: UPDATE, jobs: 2 }), now: NOW });
    const b = updateLine({ updates: view("waiting_for_jobs", { update: UPDATE, jobs: 2, lastCheckedAt: ago(0) }), now: NOW + HOUR });
    const c = updateLine({ updates: view("waiting_for_jobs", { update: UPDATE, jobs: 1 }), now: NOW });
    expect(a!.key).toBe(b!.key);
    expect(a!.key).not.toBe(c!.key);
  });
});

describe("updateLine: a Machine whose Replication paused asks to be updated", () => {
  const paused = (v: UpdatesView | null, extra: { inUpdatesSection?: boolean } = {}) => read(updateLine({ updates: v, replication: PAUSED, now: NOW, ...extra }));
  const cases: ReadonlyArray<[name: string, v: UpdatesView | null, shown: string]> = [
    ["Updates not known yet", null, "Update this Machine to keep replicating · Details"],
    ["looking for an Update", view("checking"), "Update this Machine to keep replicating · Details"],
    ["no newer release in its channel", view("up_to_date"), "Update this Machine to keep replicating · Details"],
    // Off makes no request: the line only says so, and Details shows Updates are Off.
    ["Updates are Off", view("off", { mode: "off" }), "Update this Machine to keep replicating · Details"],
    ["Updates are unavailable", view("unavailable", { reason: "Attache runs from a source checkout here." }), "Update this Machine to keep replicating · Details"],
    ["the check failed", view("check_failed", { reason: "The release server did not answer." }), "Update this Machine to keep replicating · Details"],
    ["downloading the Update", view("downloading", { update: UPDATE }), "Update this Machine to keep replicating · Details"],
    // The same buttons Settings offers for the status (contracts' `installAction`).
    ["found, not downloaded yet", view("available", { update: UPDATE }), "Update this Machine to keep replicating · Install"],
    ["the download failed, the Update still known", view("check_failed", { reason: "The download of Attache 0.7.0 failed.", update: UPDATE }), "Update this Machine to keep replicating · Install"],
    ["ready in Ask first", view("ready", { mode: "ask_first", update: UPDATE }), "Update this Machine to keep replicating · Install"],
    ["waiting for Jobs", view("waiting_for_jobs", { update: UPDATE, jobs: 2 }), "Update this Machine to keep replicating · Restart now"],
    ["after a rollback", view("up_to_date", { lastUpdate: rolledBack(ago(HOUR)) }), "Update this Machine to keep replicating · Details"],
    ["after an Update that still reads an older format", view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(HOUR)) }), "Update this Machine to keep replicating · Details"],
    // The installer is running: that is the Update the line asks for, so the line says so.
    ["installing the Update", view("installing", { update: UPDATE }), "Installing Attache 0.7.0"],
  ];
  it.each(cases)("%s", (_name, v, shown) => {
    expect(paused(v)).toBe(shown);
  });

  it("reads as a warning, and its key changes with its action, so a new action gets a fresh button", () => {
    const line = updateLine({ updates: view("up_to_date"), replication: PAUSED, now: NOW });
    expect(line).toMatchObject({ state: "paused", tone: "warn", action: { kind: "details" } });
    const ready = updateLine({ updates: view("ready", { mode: "ask_first", update: UPDATE }), replication: PAUSED, now: NOW });
    expect(ready).toMatchObject({ state: "paused", action: { kind: "install" } });
    expect(ready!.key).not.toBe(line!.key);
  });

  it("shows in Settings' Updates section too, without an action: that section offers Install now itself", () => {
    expect(paused(view("up_to_date"), { inUpdatesSection: true })).toBe("Update this Machine to keep replicating");
    expect(paused(view("ready", { mode: "ask_first", update: UPDATE }), { inUpdatesSection: true })).toBe("Update this Machine to keep replicating");
  });

  it("once Replication resumes, the line is gone, or tells of the Update that made it resume", () => {
    expect(read(updateLine({ updates: view("up_to_date"), replication: REPLICATING, now: NOW }))).toBeNull();
    expect(read(updateLine({ updates: view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(0)) }), replication: REPLICATING, now: NOW }))).toBe("Attache updated from 0.6.1 to 0.7.0 · What changed");
  });

  it("in Settings' Updates section nothing else shows: the section says it all", () => {
    expect(updateLine({ updates: view("ready", { mode: "ask_first", update: UPDATE }), replication: REPLICATING, now: NOW, inUpdatesSection: true })).toBeNull();
    expect(updateLine({ updates: view("up_to_date", { lastUpdate: rolledBack(ago(HOUR)) }), replication: null, now: NOW, inUpdatesSection: true })).toBeNull();
  });
});

describe("updateLine: Dismiss hides news of the last Update, and only that", () => {
  const cases: ReadonlyArray<[name: string, v: UpdatesView, dismissible: boolean]> = [
    ["updated", view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(HOUR)) }), true],
    ["rolled back", view("up_to_date", { lastUpdate: rolledBack(ago(HOUR)) }), true],
    ["ready in Ask first", view("ready", { mode: "ask_first", update: UPDATE }), false],
    ["waiting for Jobs", view("waiting_for_jobs", { update: UPDATE, jobs: 1 }), false],
    ["installing", view("installing", { update: UPDATE }), false],
  ];
  it.each(cases)("%s", (_name, v, dismissible) => {
    const line = updateLine({ updates: v, now: NOW });
    expect(line?.dismissible).toBe(dismissible);
    const after = updateLine({ updates: v, now: NOW, dismissed: new Set([line!.key]) });
    expect(after).toEqual(dismissible ? null : line);
  });

  it("a paused Replication cannot be dismissed", () => {
    const line = updateLine({ updates: view("up_to_date"), replication: PAUSED, now: NOW });
    expect(line?.dismissible).toBe(false);
    expect(updateLine({ updates: view("up_to_date"), replication: PAUSED, now: NOW, dismissed: new Set([line!.key]) })).toEqual(line);
  });

  it("a dismissed line stays dismissed only for its own Update: the next one shows", () => {
    const first = updateLine({ updates: view("up_to_date", { version: "0.7.0", lastUpdate: updated(ago(2 * HOUR)) }), now: NOW })!;
    const next = view("up_to_date", { version: "0.7.1", lastUpdate: { ...updated(ago(HOUR)), from: "0.7.0", to: "0.7.1" } });
    expect(read(updateLine({ updates: next, now: NOW, dismissed: new Set([first.key]) }))).toBe("Attache updated from 0.7.0 to 0.7.1 · What changed");
  });
});
