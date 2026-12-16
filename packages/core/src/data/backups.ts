import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type DatabaseSync, openDatabase } from "./database.ts";

/**
 * Backups are folders in the data directory: a consistent copy of the database (`VACUUM INTO`)
 * plus the media files, hard-linked where the disk allows so unchanged files take no extra space.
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
  bytes: number;
}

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
    db.prepare("VACUUM INTO ?").run(join(partial, "site.db"));
    const mediaFiles = dirs.mediaDir ? copyTree(dirs.mediaDir, join(partial, "media")) : 0;
    const documents = (db.prepare("SELECT count(*) AS n FROM documents").get() as { n: number }).n;
    const info: BackupInfo = {
      name,
      createdAt: at.toISOString(),
      reason,
      documents,
      mediaFiles,
      bytes: 0,
    };
    writeFileSync(join(partial, "backup.json"), `${JSON.stringify(info, null, 2)}\n`);
    // Renamed into place only when complete, so a crash never leaves a backup that looks whole.
    mkdirSync(dirs.backupDir, { recursive: true });
    renameSync(partial, dir);
    return { ...info, bytes: sizeOf(dir) };
  } catch (err) {
    rmSync(partial, { recursive: true, force: true });
    throw err;
  }
}

export function listBackups(backupDir: string): BackupInfo[] {
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir)
    .filter((name) => namePattern.test(name) && existsSync(join(backupDir, name, "backup.json")))
    .map((name) => {
      const info = JSON.parse(
        readFileSync(join(backupDir, name, "backup.json"), "utf8"),
      ) as BackupInfo;
      return { ...info, name, bytes: sizeOf(join(backupDir, name)) };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/**
 * Replace the site's data with a backup's, in one transaction, so the site is never half restored.
 * The backup's database is first brought up to this version's schema; media files missing from
 * the site are put back (files added since are left, unused). Search is rebuilt by the caller.
 */
export function restoreBackup(
  db: DatabaseSync,
  dirs: { backupDir: string; mediaDir?: string | undefined },
  name: string,
): void {
  const dir = backupPath(dirs.backupDir, name);
  const temp = join(dirs.backupDir, ".restoring.db");
  for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) rmSync(f, { force: true });
  copyFileSync(join(dir, "site.db"), temp);
  openDatabase(temp).close();

  db.prepare("ATTACH DATABASE ? AS backup").run(temp);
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
    for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) rmSync(f, { force: true });
  }
  if (dirs.mediaDir && existsSync(join(dir, "media")))
    copyTree(join(dir, "media"), dirs.mediaDir, false);
}

/**
 * Remove old automatic backups: daily ones are kept for 7 days and then one a week for 4 weeks,
 * and the 5 newest safety copies taken before a restore, and 5 from before an update. Backups made by hand are never removed.
 */
export function pruneBackups(backupDir: string): string[] {
  const removed = oldBackups(listBackups(backupDir));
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
export function recoverSite(dataDir: string, backup: string): void {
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
  for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) rmSync(f, { force: true });
  copyFileSync(join(backup, "site.db"), temp);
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
export function putBackDatabase(dataDir: string, name: string): void {
  const site = join(dataDir, "site.db");
  const temp = join(dataDir, "putting-back.db");
  copyFileSync(join(backupPath(join(dataDir, "backups"), name), "site.db"), temp);
  for (const f of [`${site}-wal`, `${site}-shm`]) rmSync(f, { force: true });
  renameSync(temp, site);
}

/** The folder of a named backup, refusing anything that isn't one (so a name can't point elsewhere). */
export function backupPath(backupDir: string, name: string): string {
  const dir = join(backupDir, name);
  if (
    !namePattern.test(name) ||
    !existsSync(join(dir, "backup.json")) ||
    !existsSync(join(dir, "site.db"))
  ) {
    throw new ContentFlurryError("CF-DOC001", { what: "backup", id: name });
  }
  return dir;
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
  if (!existsSync(from)) return 0;
  let n = 0;
  for (const entry of readdirSync(from, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const source = join(entry.parentPath, entry.name);
    const target = join(to, relative(from, source));
    n++;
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
  return n;
}

function sizeOf(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) total += statSync(join(entry.parentPath, entry.name)).size;
  }
  return total;
}

function weekOf(iso: string): string {
  const d = new Date(iso);
  const monday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)),
  );
  return monday.toISOString().slice(0, 10);
}
