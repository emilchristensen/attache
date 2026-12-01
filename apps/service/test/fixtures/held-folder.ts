/**
 * A folder something else holds, so it cannot be removed until that lets go: on Windows, a program whose working
 * folder it is, as the exiting installer of an Update holds its staged release (issue #152); elsewhere, where a
 * running program never holds a folder, its parent made read-only, so removing the folder fails the same way.
 */
import { spawn } from "node:child_process";
import { chmodSync, statSync } from "node:fs";
import { dirname } from "node:path";

export interface HeldFolder {
  /** Let go of the folder, as the installer does once it exits. */
  release(): Promise<void>;
}

export async function holdFolder(folder: string): Promise<HeldFolder> {
  if (process.platform === "win32") {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { cwd: folder, stdio: "ignore", windowsHide: true });
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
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
  const parent = dirname(folder);
  const mode = statSync(parent).mode & 0o777;
  chmodSync(parent, 0o500);
  return {
    release: async () => chmodSync(parent, mode),
  };
}
