import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Logger } from "../src/core/log.ts";
import { OutcomeWatch } from "../src/updates/outcome-watch.ts";
import { recordOutcome, stagingDir } from "../src/updates/install-records.ts";
import { holdFolder, type HeldFolder } from "./fixtures/held-folder.ts";
import { ManualClock } from "./fixtures/manual-clock.ts";

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
let state: string | null = null;
let holds: HeldFolder[] = [];

afterEach(async () => {
  if (state) chmodSync(stagingDir(state), 0o700);
  // A test may have let go already, or removed the folder since.
  for (const h of holds) await h.release().catch(() => {});
  holds = [];
  if (!state) return;
  rmSync(state, { recursive: true, force: true });
  state = null;
});

/** A Machine's state with an empty staging folder, and a watch on it that runs on a clock the test moves. */
function world(log: Logger = quiet) {
  state = mkdtempSync(join(tmpdir(), "attache-outcome-"));
  mkdirSync(stagingDir(state), { recursive: true });
  const stateDir = state;
  const clock = new ManualClock(Date.parse("2026-12-01T09:35:53.500Z"));
  const watch = new OutcomeWatch({ stateDir, log, clock, notify: async () => true, settled: () => {}, installing: () => {} });
  return {
    clock,
    watch,
    /** Stage a release as a download does: its folder, with its manifest in it. */
    stage(version: string, manifest = "{}") {
      const folder = join(stagingDir(stateDir), version);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `attache-${version}-manifest.json`), manifest);
      return folder;
    },
    staged: () => readdirSync(stagingDir(stateDir)).sort(),
    installed(outcome: "updated" | "failed", from: string, to: string) {
      recordOutcome(stateDir, { outcome, from, to, at: clock.now().toISOString(), ...(outcome === "failed" ? { reason: "The installer stopped." } : {}) });
    },
    async hold(folder: string) {
      const held = await holdFolder(folder);
      holds.push(held);
      return held;
    },
  };
}

// A folder another program holds cannot be removed on Windows; here the staging folder is made read-only instead, which
// has the same effect on macOS and Linux and none on Windows.
describe.skipIf(process.platform === "win32")("the staged release after an Update", () => {
  it("is removed once the installer that ran from it lets go, not only at the next Update", async () => {
    state = mkdtempSync(join(tmpdir(), "attache-outcome-"));
    const staged = join(stagingDir(state), "0.1.2");
    mkdirSync(staged, { recursive: true });
    writeFileSync(join(staged, "attache-0.1.2-manifest.json"), "{}");
    recordOutcome(state, { outcome: "updated", from: "0.1.1", to: "0.1.2", at: "2026-12-01T09:35:53.439Z" });
    const clock = new ManualClock(Date.parse("2026-12-01T09:35:53.500Z"));
    const watch = new OutcomeWatch({ stateDir: state, log: quiet, clock, notify: async () => true, settled: () => {}, installing: () => {} });

    // The installer is still exiting from the staged folder: it cannot be removed yet.
    chmodSync(stagingDir(state), 0o500);
    watch.settle();
    expect(existsSync(staged)).toBe(true);

    // A few seconds later the installer has gone, and the service removes the folder without waiting for an Update.
    chmodSync(stagingDir(state), 0o700);
    await clock.advance(10_000);
    expect(existsSync(staged)).toBe(false);
    watch.stop();
  });
});

describe("removing a staged release still in use", () => {
  it("also removes the release of an Update that settles while it still waits", async () => {
    const w = world();
    const held = await w.hold(w.stage("0.7.0"));
    w.installed("updated", "0.6.0", "0.7.0");
    w.watch.settle();
    expect(w.staged()).toEqual(["0.7.0"]);

    // The next Update, to 0.7.1, is staged, and its installer fails before it ever stops this service.
    w.stage("0.7.1");
    w.installed("failed", "0.7.0", "0.7.1");
    w.watch.settle();
    await held.release();
    await w.clock.advance(3 * 60_000);
    expect(w.staged()).toEqual([]);
    w.watch.stop();
  });

  it("never removes a release staged again under the same name since", async () => {
    const w = world();
    w.stage("0.7.0");
    // A download Ask first left waiting, which something still holds when the service starts.
    const held = await w.hold(w.stage("0.7.1", "the earlier download"));
    w.installed("updated", "0.6.0", "0.7.0");
    w.watch.settle();
    expect(w.staged()).toEqual(["0.7.1"]);

    // It lets go, and before the next try the check stages 0.7.1 again.
    await held.release();
    rmSync(join(stagingDir(state!), "0.7.1"), { recursive: true });
    const fresh = w.stage("0.7.1", "the new download");
    await w.clock.advance(10 * 60_000);
    expect(readFileSync(join(fresh, "attache-0.7.1-manifest.json"), "utf8")).toBe("the new download");
    w.watch.stop();
  });

  // Windows has no permission bits that stop the staging folder being listed.
  it.skipIf(process.platform === "win32")("never removes a release staged later when the staging folder could not be listed at first", async () => {
    const w = world();
    w.stage("0.7.0");
    w.installed("updated", "0.6.0", "0.7.0");
    chmodSync(stagingDir(state!), 0o000);
    w.watch.settle();
    chmodSync(stagingDir(state!), 0o700);

    // A check finds 0.7.1 and stages it for the next Update; nothing is removed, since nothing was known by its folder.
    w.stage("0.7.1");
    await w.clock.advance(10 * 60_000);
    expect(w.staged()).toEqual(["0.7.0", "0.7.1"]);
    w.watch.stop();
  });

  it.skipIf(process.platform === "win32")("warns once it has been held for 10 minutes, even when a try then could not reach the staging folder", async () => {
    const warnings: string[] = [];
    const w = world({ ...quiet, warn: (message: string) => warnings.push(message) });
    w.stage("0.7.0");
    await w.hold(join(stagingDir(state!), "0.7.0"));
    w.installed("updated", "0.6.0", "0.7.0");
    w.watch.settle();
    await w.clock.advance(9 * 60_000);
    expect(warnings).toEqual([]);

    // The try after the 10 minutes cannot even reach the staging folder; the next one finds the release still held.
    chmodSync(stagingDir(state!), 0o000);
    await w.clock.advance(90_000);
    chmodSync(stagingDir(state!), 0o700);
    await w.clock.advance(2 * 60_000);
    expect(warnings.filter((m) => m.includes("still in use after 10 minutes"))).toHaveLength(1);
    w.watch.stop();
  });
});
