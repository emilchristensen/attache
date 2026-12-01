/**
 * A folder something else holds, so it cannot be removed until that lets go: on Windows, a program whose working
 * folder it is, as the exiting installer of an Update holds its staged release (issue #152); elsewhere, where a
 * running program never holds a folder, the folder made read-only with a file in it, so removing it fails the same
 * way while the folders beside it can still be removed.
 */
import { spawn } from "node:child_process";
import { chmodSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface HeldFolder {
  /** Let go of the folder, as the installer does once it exits. */
  release(): Promise<void>;
}

export async function holdFolder(folder: string): Promise<HeldFolder> {
  if (process.platform === "win32") {
    // The child opens its working folder while it starts, after `spawn` fires: it holds the folder once it says so.
    const child = spawn(process.execPath, ["-e", "process.stdout.write('held\\n'); setInterval(() => {}, 1000)"], { cwd: folder, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    await new Promise<void>((resolve, reject) => {
      child.stdout.once("data", () => resolve());
      child.once("error", reject);
      child.once("exit", (code) => reject(new Error(`the process holding ${folder} exited (${code}) before it held it`)));
    });
    return {
      release: () =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) return resolve();
          child.once("exit", () => resolve());
          child.kill();
        }),
    };
  }
  // An empty read-only folder can still be removed: its parent says so. One with a file in it cannot.
  writeFileSync(join(folder, ".held"), "");
  const mode = statSync(folder).mode & 0o777;
  chmodSync(folder, 0o500);
  return {
    release: async () => chmodSync(folder, mode),
  };
}
