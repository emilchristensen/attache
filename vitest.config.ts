import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/*/test/**/*.test.ts", "packages/*/test/**/*.test.ts", "scripts/test/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    // expect.poll waits for state the service settles in the background, such as the session context
    // it rewrites 300 ms after a save. Under a full run that takes 550 to 750 ms, too close to the
    // default 1 s. A poll still returns as soon as it matches, and the test's own timeout still applies.
    expect: { poll: { timeout: 10_000 } },
    pool: "forks",
    // At most six test files at a time. Many tests start Node (the service, `attache` commands, stand-ins for Claude Code,
    // secret-tool and PowerShell), and on a Mac whose endpoint security scans the Node executable on every start, the
    // whole computer starts about five Node processes a second, one after another. With a worker per core, each suite
    // queues more starts than that, and when two suites share the computer a start waits seconds: under that load 25
    // tests timed out. With six workers none did, and the run took 10% longer (issue #9).
    // Never more than Vitest's own default (a worker per core but one): on a 4-core CI runner six workers made every
    // test about three times slower, and the multi-Machine tests ran past their timeouts.
    maxWorkers: Math.max(1, Math.min(6, availableParallelism() - 1)),
    // One temporary folder for the whole run, removed when it ends (scripts/test-run-folder.mjs).
    globalSetup: ["scripts/test-run-folder.mjs"],
    setupFiles: ["apps/service/test/setup-env.ts"],
  },
});
