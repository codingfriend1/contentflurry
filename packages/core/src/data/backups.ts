import {
  closeSync,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join, relative } from "node:path";
import { pipeline } from "node:stream/promises";
import { constants, createZstdDecompress, zstdCompressSync } from "node:zlib";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type DatabaseSync, openDatabase } from "./database.ts";

/**
 * Backups are folders in the data directory: a consistent copy of the database (`VACUUM INTO`),
 * compressed, plus the media files, hard-linked where the disk allows so unchanged files take no
 * extra space.
 * Only the broker calls these (invariant 1); it checks permissions first.
 */

export type BackupReason =
  "manual" | "daily" | "before-restore" | "before-update" | "before-change";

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
  db: DatabaseSync,
  dirs: { backupDir: string; mediaDir?: string | undefined },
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
    const mediaFiles = dirs.mediaDir ? copyTree(dirs.mediaDir, join(partial, "media")) : 0;
    const documents = (db.prepare("SELECT count(*) AS n FROM documents").get() as { n: number }).n;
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

/**
 * How much space the backups add to the site. An image that several backups hold, or that the site
 * still has, is one file on the disk, so it's counted once or not at all.
 */
export function backupSpace(dirs: { backupDir: string; mediaDir?: string | undefined }): number {
  const counted = new Set(files(dirs.mediaDir).map((file) => statSync(file, { bigint: true }).ino));
  let total = 0n;
  for (const file of files(dirs.backupDir)) {
    const { ino, size } = statSync(file, { bigint: true });
    if (!counted.has(ino)) total += size;
    counted.add(ino);
  }
  return Number(total);
}

/**
 * Unpack a backup's database into a file of its own, ready to read. One that was cut short or changed
 * is refused here, before anything on the site is touched.
 */
export async function unpackDatabase(backup: string, to: string): Promise<void> {
  for (const f of [to, `${to}-wal`, `${to}-shm`]) rmSync(f, { force: true });
  try {
    await pipeline(
      createReadStream(join(backup, backupDatabase)),
      createZstdDecompress(),
      createWriteStream(to, { mode: 0o600, flush: true }),
    );
    if (!isWhole(to)) throw new ContentFlurryError("CF-BAK005", {});
  } catch (err) {
    rmSync(to, { force: true });
    // What the unpacking itself says, unlike a full disk or a file that can't be read.
    const damaged = /^Z(_|STD)/.test(String((err as NodeJS.ErrnoException).code));
    throw damaged ? new ContentFlurryError("CF-BAK005", {}) : err;
  }
}

/**
 * Replace the site's data with a backup's, in one transaction, so the site is never half restored.
 * `unpacked` is the backup's database from `unpackDatabase`, and is first brought up to this
 * version's schema. Media files missing from the site are put back (files added since are left,
 * unused). Search is rebuilt by the caller.
 */
export function restoreBackup(
  db: DatabaseSync,
  dirs: { backupDir: string; mediaDir?: string | undefined },
  name: string,
  unpacked: string,
): void {
  const dir = backupPath(dirs.backupDir, name);
  openDatabase(unpacked).close();

  db.prepare("ATTACH DATABASE ? AS backup").run(unpacked);
  try {
    const tables = (
      db
        .prepare(
          "SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'search' AND name NOT LIKE 'search_%' AND name NOT IN ('principals', 'sessions', 'invites', 'passkeys', 'api_keys', 'webhooks', 'webhook_deliveries', 'plugin_jobs', 'plugin_schedules', 'plugin_services', 'plugin_calls', 'mail_settings', 'mail_waiting', 'cdn_settings', 'saved_views', 'offsite_settings', 'offsite_files', 'update_check', 'member_settings', 'members', 'member_passkeys', 'member_sessions', 'member_codes', 'member_help', 'member_mail', 'comment_settings', 'comments', 'comments_closed', 'roles', 'erasures', 'shares', 'type_access', 'sensitive_actions', 'groups', 'group_members', 'role_holders')",
        )
        .all() as { name: string }[]
    ).map((t) => t.name);
    // Comments belong to members, so the same goes for them: one that was deleted doesn't come back.
    // Members stay as they are now too: a restore can't bring back someone who deleted their account,
    // lift a ban or undo a change to how someone signs in. Only a site that never had any, such as a
    // new server, gets them from the backup. Sign-ins, codes and waiting emails never come back.
    const unused = db
      .prepare(
        "SELECT NOT EXISTS (SELECT 1 FROM main.members) AND NOT EXISTS (SELECT 1 FROM main.member_settings) AS yes",
      )
      .get() as { yes: number };
    if (unused.yes)
      tables.push(
        "member_settings",
        "members",
        "member_passkeys",
        "member_help",
        "comment_settings",
        "comments",
        "comments_closed",
      );
    const membersOnly = db
      .prepare("SELECT id FROM main.documents WHERE audience = 'members'")
      .all() as { id: string }[];
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("PRAGMA defer_foreign_keys = ON");
      for (const table of tables) {
        const mine = columns(db, "main", table);
        const theirs = new Set(columns(db, "backup", table));
        const shared = mine
          .filter((c) => theirs.has(c))
          .map((c) => `"${c}"`)
          .join(", ");
        db.exec(`DELETE FROM main."${table}"`);
        if (shared)
          db.exec(
            `INSERT INTO main."${table}" (${shared}) SELECT ${shared} FROM backup."${table}"`,
          );
      }
      // Who can open what stays as it is now, so a restore can't bring back access someone lost.
      db.exec("DELETE FROM main.shares WHERE document_id NOT IN (SELECT id FROM main.documents)");
      // For the same reason, a page that only members can open now isn't opened to everyone by a backup
      // from before that. One the backup kept for members stays that way too.
      const keep = db.prepare("UPDATE main.documents SET audience = 'members' WHERE id = ?");
      for (const { id } of membersOnly) keep.run(id);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } finally {
    db.exec("DETACH DATABASE backup");
  }
  if (dirs.mediaDir && existsSync(join(dir, "media")))
    copyTree(join(dir, "media"), dirs.mediaDir, false);
}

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
export function oldBackups(
  all: readonly Pick<BackupInfo, "name" | "createdAt" | "reason">[],
): string[] {
  const keep = new Set<string>();
  const daily = all.filter((b) => b.reason === "daily");
  for (const b of daily.slice(0, 7)) keep.add(b.name);
  const weeks = new Set<string>();
  for (const b of daily.slice(7)) {
    const week = weekOf(b.createdAt);
    if (weeks.size < 4 && !weeks.has(week)) {
      weeks.add(week);
      keep.add(b.name);
    }
  }
  for (const reason of ["before-restore", "before-update", "before-change"])
    for (const b of all.filter((b) => b.reason === reason).slice(0, 5)) keep.add(b.name);
  return all.filter((b) => b.reason !== "manual" && !keep.has(b.name)).map((b) => b.name);
}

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

/**
 * Put a whole backup in place on a new server: content, people, roles and passkeys too, unlike a
 * restore. Only where there's no content yet and the site isn't running. Nobody is signed in
 * afterwards, and old invites and keys for outside tools don't come back.
 */
export async function recoverSite(dataDir: string, backup: string): Promise<void> {
  const site = join(dataDir, "site.db");
  if (existsSync(site)) {
    const db = openDatabase(site);
    try {
      if ((db.prepare("SELECT count(*) AS n FROM documents").get() as { n: number }).n)
        throw new ContentFlurryError("CF-BAK004", {
          reason: "it already has content, which would be lost",
        });
      try {
        // Fails while anything else has the database open.
        db.exec("PRAGMA journal_mode = DELETE");
      } catch {
        throw new ContentFlurryError("CF-BAK004", { reason: "the site is running. Stop it first" });
      }
    } finally {
      db.close();
    }
  }
  const temp = join(dataDir, "recovering.db");
  await unpackDatabase(backup, temp);
  const db = openDatabase(temp);
  try {
    db.exec(
      "DELETE FROM sessions; DELETE FROM invites; DELETE FROM api_keys; DELETE FROM member_sessions; DELETE FROM member_codes; DELETE FROM mail_waiting; DELETE FROM member_mail; DELETE FROM webhook_deliveries; DELETE FROM plugin_jobs; DELETE FROM plugin_schedules; DELETE FROM plugin_calls; DELETE FROM offsite_settings; DELETE FROM offsite_files; PRAGMA journal_mode = DELETE;",
    );
  } finally {
    db.close();
  }
  if (existsSync(join(backup, "media"))) copyTree(join(backup, "media"), join(dataDir, "media"));
  // Last, so a crash before this leaves the folder ready to try again.
  for (const f of [`${site}-wal`, `${site}-shm`]) rmSync(f, { force: true });
  renameSync(temp, site);
}

/**
 * Put the whole database back as it was just before an update that didn't work, people and sign-ins
 * included. Only while nothing has it open. Images are only ever added, so they can stay.
 */
export async function putBackDatabase(dataDir: string, name: string): Promise<void> {
  const site = join(dataDir, "site.db");
  const temp = join(dataDir, "putting-back.db");
  await unpackDatabase(backupPath(join(dataDir, "backups"), name), temp);
  for (const f of [`${site}-wal`, `${site}-shm`]) rmSync(f, { force: true });
  renameSync(temp, site);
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

/**
 * Compress a file in pieces, so a large database never has to fit in memory. Each piece is a whole
 * Zstandard frame with a checksum, and frames after each other are one valid file.
 */
function compress(from: string, to: string): void {
  const source = openSync(from, "r");
  const target = openSync(to, "wx", 0o600);
  try {
    const piece = Buffer.allocUnsafe(16 * 1024 * 1024);
    for (let n = readSync(source, piece); n > 0; n = readSync(source, piece)) {
      const packed = zstdCompressSync(piece.subarray(0, n), {
        params: { [constants.ZSTD_c_checksumFlag]: 1 },
      });
      for (let at = 0; at < packed.length; ) at += writeSync(target, packed, at);
    }
    fsyncSync(target);
  } finally {
    closeSync(source);
    closeSync(target);
  }
}

/**
 * Whether a database file is as long as its own header says. The checksums notice a changed or cut
 * piece, but not a whole piece missing from the end.
 */
function isWhole(file: string): boolean {
  const header = Buffer.alloc(100);
  const fd = openSync(file, "r");
  try {
    readSync(fd, header);
  } finally {
    closeSync(fd);
  }
  // SQLite writes its largest page size, 65536, as 1.
  const pageSize = header.readUInt16BE(16) === 1 ? 65_536 : header.readUInt16BE(16);
  return pageSize > 0 && statSync(file).size === pageSize * header.readUInt32BE(28);
}

function folderName(at: Date, reason: BackupReason): string {
  return `${at.toISOString().slice(0, 19).replaceAll(":", "-")}Z-${reason}`;
}

function columns(db: DatabaseSync, schema: string, table: string): string[] {
  return (db.prepare(`PRAGMA ${schema}.table_info("${table}")`).all() as { name: string }[]).map(
    (c) => c.name,
  );
}

/** Copy every file under `from` into `to`, hard-linking when possible. Returns the number of files. */
function copyTree(from: string, to: string, overwrite = true): number {
  const all = files(from);
  for (const source of all) {
    const target = join(to, relative(from, source));
    if (existsSync(target)) {
      if (!overwrite) continue;
      rmSync(target);
    }
    mkdirSync(join(target, ".."), { recursive: true });
    try {
      linkSync(source, target);
    } catch {
      copyFileSync(source, target);
    }
  }
  return all.length;
}

/** Every file under a folder, or none when there's no such folder. */
function files(dir: string | undefined): string[] {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

function weekOf(iso: string): string {
  const d = new Date(iso);
  const monday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)),
  );
  return monday.toISOString().slice(0, 10);
}
