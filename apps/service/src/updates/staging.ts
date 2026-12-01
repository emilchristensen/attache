/**
 * Staging an Update (spec #130, "Release feed client"): the release's signed
 * manifest, its signature and this computer's archive go into
 * `<state>/updates/staging/<version>/`, a release folder like the one the
 * release build writes, and the whole folder is checked as an installer
 * checks it: the signature, then the archive's size and SHA-256. Nothing else
 * is ever kept there: staging an Update removes whatever it supersedes, and a
 * release that fails the check leaves nothing behind.
 */
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { manifestFileName, signatureFileName, type ReleaseManifest } from "../release/manifest.ts";
import { keepNextReleaseKey } from "../release/trusted-keys.ts";
import { ReleaseRefusedError, verifyReleaseFolder } from "../release/verify-release.ts";
import type { FoundUpdate } from "./find-update.ts";
import { stagingDir } from "./install-records.ts";
import type { ReleaseFeed } from "./release-feed.ts";

export interface StagedUpdate {
  manifest: ReleaseManifest;
  /** The release folder, and the archive in it. */
  folder: string;
  archive: string;
}

export interface StageInput {
  feed: ReleaseFeed;
  found: FoundUpdate;
  target: string;
  stateDir: string;
  trustedKeys: readonly string[];
  /** Aborts once the download is no longer wanted: it stops and makes no retry. */
  signal?: AbortSignal;
}

/**
 * A staged release as it was found: its folder's name, and which folder that was (`null` when it could not be told),
 * so a release staged again under the same name since is never taken for it.
 */
export interface StagedRelease {
  name: string;
  id: string | null;
}

/** A staged release that could not be removed, and why (`EBUSY` or `EPERM` while a Windows installer still holds it). */
export interface StagedLeft extends StagedRelease {
  code: string;
}

/** An earlier download of the same release is still in use, so it cannot be replaced yet. */
export class StagingInUseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingInUseError";
  }
}

/** Which folder this is: a folder removed and made again under the same name is a different one. */
function folderId(path: string): string {
  const s = statSync(path, { bigint: true });
  return `${s.dev}:${s.ino}:${s.birthtimeNs}`;
}

/** The staged releases there are now. Throws as listing the staging folder does. */
export function listStaged(stateDir: string): StagedRelease[] {
  const root = stagingDir(stateDir);
  return readdirSync(root).flatMap((name) => {
    try {
      return [{ name, id: folderId(join(root, name)) }];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  });
}

/**
 * Remove these staged releases; one that is gone, or was staged again since, is done with. Returns the ones still in
 * use (a Windows installer that is just exiting holds its release folder): the caller decides when to try again.
 */
export function removeStaged(stateDir: string, releases: readonly StagedRelease[]): StagedLeft[] {
  const root = stagingDir(stateDir);
  const left: StagedLeft[] = [];
  for (const release of releases) {
    const folder = join(root, release.name);
    try {
      if (release.id !== null && folderId(folder) !== release.id) continue;
      rmSync(folder, { recursive: true, force: true });
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "unknown";
      if (code !== "ENOENT") left.push({ ...release, code });
    }
  }
  return left;
}

/** Remove every staged release; returns the ones still in use. */
export function clearStaging(stateDir: string): StagedLeft[] {
  return removeStaged(stateDir, listStaged(stateDir));
}

/**
 * Download the found Update's archive for `target` next to its signed manifest and check the folder.
 * Throws `ReleaseRefusedError` when the archive is missing or does not match the manifest, `StagingInUseError` while an
 * earlier download of the same release is still in use, and as the feed does when a download fails.
 */
export async function stageUpdate(input: StageInput): Promise<StagedUpdate> {
  const { manifest } = input.found;
  const artifact = manifest.artifacts[input.target];
  if (!artifact) throw new ReleaseRefusedError(`Attache ${manifest.version} has no release for ${input.target}.`);
  const url = input.found.assets.get(artifact.name);
  if (!url) throw new ReleaseRefusedError(`${artifact.name} is missing from Attache ${manifest.version}'s release, so it was refused.`);
  mkdirSync(stagingDir(input.stateDir), { recursive: true, mode: 0o700 });
  // Never write into an earlier download of this release that is still in use: a try at removing it would take the new one too.
  const held = clearStaging(input.stateDir).find((l) => l.name === manifest.version);
  if (held) throw new StagingInUseError(`an earlier download of it is still in use (${held.code}), so it was left alone. It is downloaded again at the next check.`);
  const folder = join(stagingDir(input.stateDir), manifest.version);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(join(folder, manifestFileName(manifest.version)), input.found.signed.manifest);
    writeFileSync(join(folder, signatureFileName(manifest.version)), input.found.signed.signature);
    const archive = join(folder, artifact.name);
    await input.feed.downloadTo(url, archive, artifact.size, input.signal);
    const verified = await verifyReleaseFolder(folder, { trustedKeys: input.trustedKeys, version: manifest.version, targets: [input.target] });
    // The whole release checked out, so a next key it names is one this Machine may trust from now on (ADR 0007).
    keepNextReleaseKey(input.stateDir, verified.manifest);
    return { manifest: verified.manifest, folder, archive };
  } catch (e) {
    rmSync(folder, { recursive: true, force: true });
    throw e;
  }
}
