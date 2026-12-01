import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OutcomeWatch } from "../src/updates/outcome-watch.ts";
import { recordOutcome, stagingDir } from "../src/updates/install-records.ts";
import { ManualClock } from "./fixtures/manual-clock.ts";

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
let state: string | null = null;

afterEach(() => {
  if (!state) return;
  chmodSync(stagingDir(state), 0o700);
  rmSync(state, { recursive: true, force: true });
  state = null;
});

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
