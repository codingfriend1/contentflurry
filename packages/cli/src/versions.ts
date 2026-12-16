import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ContentFlurryError, olderVersion, putBackDatabase } from "@contentflurry/core";
import type { UpdateResult } from "@contentflurry/server";

/**
 * Versions of ContentFlurry installed from the admin (D-099). They live beside the data, not in the
 * site's folder, so deploying that folder again can't put an older version on a newer database:
 *
 *   <data>/versions/state.json
 *   <data>/versions/<version>-<random>/node_modules/contentflurry
 */
interface Installed {
  version: string;
  dir: string;
}

interface VersionState {
  /** The version to run instead of the one in the site's folder. */
  active: Installed | null;
  /** A switch that hasn't finished. Left over at a start, it means the new version stopped the site. */
  trying: { version: string; from: string; backup: string; pid: number } | null;
  last: UpdateResult | null;
}

const folder = (dataDir: string) => join(dataDir, "versions");

export function readState(dataDir: string): VersionState {
  try {
    return {
      active: null,
      trying: null,
      last: null,
      ...JSON.parse(readFileSync(join(folder(dataDir), "state.json"), "utf8")),
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { active: null, trying: null, last: null };
    throw new ContentFlurryError("CF-UPD002", {
      reason: `${join(folder(dataDir), "state.json")} can't be read`,
    });
  }
}

export function writeState(dataDir: string, state: VersionState): void {
  const file = join(folder(dataDir), "state.json");
  mkdirSync(folder(dataDir), { recursive: true });
  // Renamed into place, so a crash never leaves half a file.
  writeFileSync(`${file}.partial`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.partial`, file);
}

export const installDir = (dataDir: string, dir: string) => join(folder(dataDir), dir);
export const packageIn = (dir: string) => join(dir, "node_modules", "contentflurry");

/** The version installed from the admin, if it's newer than the one that's running. */
export function newerInstalled(dataDir: string, running: string): string | null {
  const { active } = readState(dataDir);
  if (!active || !olderVersion(running, active.version)) return null;
  const entry = join(packageIn(installDir(dataDir, active.dir)), "src", "index.js");
  if (!existsSync(entry))
    throw new ContentFlurryError("CF-UPD002", {
      reason: `ContentFlurry ${active.version} is missing from ${folder(dataDir)}`,
    });
  return entry;
}

const alive = (pid: number) => {
  // In a container every start can have the same number.
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Before a site starts: undo a switch that stopped it, and remove versions it no longer uses. */
export async function settleVersions(dataDir: string, running: string): Promise<VersionState> {
  if (!existsSync(folder(dataDir))) return { active: null, trying: null, last: null };
  const state = readState(dataDir);
  const { trying } = state;
  // Another process of this site is switching right now.
  if (trying && alive(trying.pid)) return state;
  if (trying) {
    await putBackDatabase(dataDir, trying.backup);
    state.trying = null;
    state.last = {
      version: trying.version,
      from: trying.from,
      at: new Date().toISOString(),
      ok: false,
      problem: "The new version stopped unexpectedly",
      backup: trying.backup,
    };
  }
  // The site's folder has caught up, so it's in charge again.
  if (state.active && !olderVersion(running, state.active.version)) state.active = null;
  writeState(dataDir, state);
  for (const entry of readdirSync(folder(dataDir), { withFileTypes: true }))
    if (entry.isDirectory() && entry.name !== state.active?.dir)
      rmSync(installDir(dataDir, entry.name), { recursive: true, force: true });
  return state;
}
