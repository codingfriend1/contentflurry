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
import { compress, copyFiles, type Keep, outdated, spaceUsed } from "@contentflurry/backups";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Database } from "../database.ts";

/**
 * Backups are folders in the data directory: a consistent copy of the database (`VACUUM INTO`),
 * compressed, plus the media files, hard-linked where the disk allows so unchanged files take no
 * extra space.
 * Only the broker calls these (invariant 1); it checks permissions first.
 */

export type BackupReason =
  "manual" | "daily" | "before-restore" | "before-update" | "before-change";

/** Where backups are kept, and where the site's images are. */
export interface BackupDirs {
  backupDir: string;
  mediaDir?: string | undefined;
}

export interface BackupInfo {
  name: string;
  createdAt: string;
  reason: BackupReason;
  documents: number;
  mediaFiles: number;
}

/** The database in a backup folder. Zstandard, so `zstd -d` opens it without ContentFlurry. */
export const backupDatabase = "site.db.zst";

const namePattern = /^[0-9TZ-]+-(manual|daily|before-restore|before-update|before-change)$/;

export function createBackup(
  db: Database,
  dirs: BackupDirs,
  reason: BackupReason,
  now: Date,
): BackupInfo {
  // Names go by the second, and say which is newest. Another in the same second takes the next one.
  const taken = new Set(listBackups(dirs.backupDir).map((b) => b.createdAt));
  let at = new Date(Math.floor(now.getTime() / 1000) * 1000);
  while (taken.has(at.toISOString())) at = new Date(at.getTime() + 1000);
  const name = folderName(at, reason);
  const dir = join(dirs.backupDir, name);
  const partial = `${dir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  try {
    const plain = join(partial, "site.db");
    db.prepare("VACUUM INTO ?").run(plain);
    compress(plain, join(partial, backupDatabase));
    rmSync(plain);
    const mediaFiles = dirs.mediaDir ? copyFiles(dirs.mediaDir, join(partial, "media")) : 0;
    const documents = db.documents.count();
    const info: BackupInfo = {
      name,
      createdAt: at.toISOString(),
      reason,
      documents,
      mediaFiles,
    };
    writeFileSync(join(partial, "backup.json"), `${JSON.stringify(info, null, 2)}\n`);
    // Renamed into place only when complete, so a crash never leaves a backup that looks whole.
    mkdirSync(dirs.backupDir, { recursive: true });
    renameSync(partial, dir);
    return info;
  } catch (err) {
    rmSync(partial, { recursive: true, force: true });
    throw err;
  }
}

export function listBackups(backupDir: string): BackupInfo[] {
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir)
    .filter((name) => isBackup(backupDir, name))
    .map((name) => {
      const info = JSON.parse(
        readFileSync(join(backupDir, name, "backup.json"), "utf8"),
      ) as BackupInfo;
      return { ...info, name };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** How much space the backups add to the site, whose images they share. */
export const backupSpace = (dirs: BackupDirs): number => spaceUsed(dirs.backupDir, dirs.mediaDir);

/**
 * Remove old automatic backups: daily ones are kept for 7 days and then one a week for 4 weeks,
 * and the 5 newest safety copies taken before a restore, and 5 from before an update. Backups made
 * by hand are never removed, and neither is `inUse`.
 */
export function pruneBackups(backupDir: string, inUse?: string): string[] {
  const removed = oldBackups(listBackups(backupDir)).filter((name) => name !== inUse);
  for (const name of removed) rmSync(join(backupDir, name), { recursive: true, force: true });
  return removed;
}

/** Which backups are old enough to go, newest first in `all`. The same rule holds off the server. */
export const oldBackups = (
  all: readonly Pick<BackupInfo, "name" | "createdAt" | "reason">[],
): string[] =>
  outdated(all, {
    daily: { newest: 7, weeks: 4 },
    "before-restore": { newest: 5 },
    "before-update": { newest: 5 },
    "before-change": { newest: 5 },
  } satisfies Partial<Record<BackupReason, Keep>>);

/** When and why a backup was made, from its name, or null if it isn't one's name. */
export function readBackupName(
  name: string,
): Pick<BackupInfo, "name" | "createdAt" | "reason"> | null {
  const m =
    /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z-(manual|daily|before-restore|before-update|before-change)$/.exec(
      name,
    );
  return m
    ? { name, createdAt: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.000Z`, reason: m[5] as BackupReason }
    : null;
}

/** The folder of a named backup, refusing anything that isn't one (so a name can't point elsewhere). */
export function backupPath(backupDir: string, name: string): string {
  if (!isBackup(backupDir, name))
    throw new ContentFlurryError("CF-DOC001", { what: "backup", id: name });
  return join(backupDir, name);
}

const isBackup = (backupDir: string, name: string) =>
  namePattern.test(name) &&
  ["backup.json", backupDatabase].every((f) => existsSync(join(backupDir, name, f)));

function folderName(at: Date, reason: BackupReason): string {
  return `${at.toISOString().slice(0, 19).replaceAll(":", "-")}Z-${reason}`;
}
