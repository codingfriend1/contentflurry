import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { copyFiles, DamagedCopy, decompress } from "@contentflurry/backups";
import { part } from "../../collections/settings.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { inSql, type Restore } from "../../query/table.ts";
import { ActivitySeal } from "../activity-seal.ts";
import { type Database, openDatabase } from "../database.ts";
import { tables } from "../tables.ts";
import { type BackupDirs, backupDatabase, backupPath } from "./files.ts";

// Putting a backup back: over the site as it is, on a new server, or after an update that failed.

/**
 * Unpack a backup's database into a file of its own, ready to read. One that was cut short or changed
 * is refused here, before anything on the site is touched.
 */
export async function unpackDatabase(backup: string, to: string): Promise<void> {
  for (const f of [to, `${to}-wal`, `${to}-shm`]) rmSync(f, { force: true });
  try {
    await decompress(join(backup, backupDatabase), to);
  } catch (err) {
    throw err instanceof DamagedCopy ? new ContentFlurryError("CF-BAK005", {}) : err;
  }
}

/**
 * Replace the site's data with a backup's, in one transaction, so the site is never half restored.
 * `unpacked` is the backup's database from `unpackDatabase`, and is first brought up to this
 * version's schema. Media files missing from the site are put back (files added since are left,
 * unused). Search is rebuilt by the caller.
 */
export function restoreBackup(
  db: Database,
  dirs: BackupDirs,
  name: string,
  unpacked: string,
): void {
  const dir = backupPath(dirs.backupDir, name);
  openDatabase(unpacked).close();

  db.prepare("ATTACH DATABASE ? AS backup").run(unpacked);
  try {
    // Members stay as they are now: a restore can't bring back someone who deleted their account, lift
    // a ban or undo a change to how someone signs in. Only a site that never had any, such as a new
    // server, gets them from the backup. Comments belong to members, so the same goes for them: they're
    // items, and the ones there are now are kept, so a comment someone deleted, or one of an account
    // that's gone, can't come back.
    const unused = !db.members.any() && !part(db, "members").get();
    const restored = tablesThat("replace", ...(unused ? (["members"] as const) : []));
    const idsFor = (audience: "members" | "team") =>
      db.documents
        .find({ audience })
        .only("id")
        .all()
        .map((d) => d.id);
    const closed = { members: idsFor("members"), team: idsFor("team") };
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("PRAGMA defer_foreign_keys = ON");
      // All of them are emptied first, because deleting an item also deletes its versions.
      if (!unused) {
        db.exec(
          "CREATE TEMP TABLE kept_comments AS SELECT * FROM main.documents WHERE type = 'comments'",
        );
        db.exec(
          "CREATE TEMP TABLE kept_said AS SELECT * FROM main.versions WHERE document_id IN (SELECT id FROM temp.kept_comments)",
        );
      }
      // Fields of settings that stay as they are now while the rest comes back, kept aside first.
      const apart = fieldsApart(
        restored.map((t) => t.name),
        unused,
      );
      for (const { name, keep } of apart)
        if (keep) db.exec(`CREATE TEMP TABLE kept_${name} AS SELECT ${keep} FROM main.${name}`);
      for (const { name } of restored) db.exec(`DELETE FROM main.${name}`);
      for (const { name, columns } of restored)
        db.exec(`INSERT INTO main.${name} (${columns}) SELECT ${columns} FROM backup.${name}`);
      for (const { name, keep, bring } of apart) {
        if (keep) {
          db.exec(`UPDATE main.${name} SET (${keep}) = (SELECT ${keep} FROM temp.kept_${name})
            WHERE EXISTS (SELECT 1 FROM temp.kept_${name})`);
          db.exec(`DROP TABLE temp.kept_${name}`);
        }
        if (bring) {
          // Settings have one row, which there's to be for what comes back.
          db.exec(`INSERT OR IGNORE INTO main.${name} (id) SELECT id FROM backup.${name}`);
          db.exec(`UPDATE main.${name} SET (${bring}) = (SELECT ${bring} FROM backup.${name})
            WHERE EXISTS (SELECT 1 FROM backup.${name})`);
        }
      }
      if (!unused) {
        db.exec(
          "DELETE FROM main.versions WHERE document_id IN (SELECT id FROM main.documents WHERE type = 'comments')",
        );
        db.exec("DELETE FROM main.documents WHERE type = 'comments'");
        db.exec("INSERT INTO main.documents SELECT * FROM temp.kept_comments");
        db.exec("INSERT INTO main.versions SELECT * FROM temp.kept_said");
        db.exec("DROP TABLE temp.kept_comments");
        db.exec("DROP TABLE temp.kept_said");
      }
      restorePlainKinds(db);
      // Who can open what stays as it is now, so a restore can't bring back access someone lost.
      db.exec("DELETE FROM main.shares WHERE document_id NOT IN (SELECT id FROM main.documents)");
      // For the same reason, a page that only members or the team can open now isn't opened to more people
      // by a backup from before that. One the backup kept for fewer stays that way too.
      db.documents
        .find({ id: { $in: closed.members }, audience: "everyone" })
        .set({ audience: "members" });
      db.documents.find({ id: { $in: closed.team } }).set({ audience: "team" });
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } finally {
    db.exec("DETACH DATABASE backup");
  }
  if (dirs.mediaDir && existsSync(join(dir, "media")))
    copyFiles(join(dir, "media"), dirs.mediaDir, false);
}

/**
 * The tables of kinds that are never published, such as a contact form's messages, come back as the
 * backup has them, like the rest of the content (D-255). A table is made again only from a statement
 * that makes that table or one of its indexes, and nothing else, whatever the backup's file says.
 */
function restorePlainKinds(db: Database): void {
  const named = (where: "main" | "backup", type: "table" | "index") =>
    db.ask<{ name: string; tbl: string; sql: string | null }>(
      `SELECT name, tbl_name AS tbl, sql FROM ${where}.sqlite_master WHERE type = ? AND tbl_name GLOB 'kind_*'`,
      type,
    );
  const fits = (name: string) => /^kind_[a-z][a-z0-9_]*$/.test(name);
  for (const { name } of named("main", "table")) if (fits(name)) db.exec(`DROP TABLE main.${name}`);
  for (const { name, sql } of named("backup", "table")) {
    if (!fits(name) || !sql?.startsWith(`CREATE TABLE ${name} (`)) continue;
    // Prepared, so only the statement that makes the table runs.
    db.prepare(sql).run();
    db.exec(`INSERT INTO main.${name} SELECT * FROM backup.${name}`);
  }
  for (const { name, tbl, sql } of named("backup", "index"))
    if (
      fits(tbl) &&
      [`CREATE INDEX ${name} ON ${tbl} (`, `CREATE INDEX IF NOT EXISTS ${name} ON ${tbl} (`].some(
        (start) => sql?.startsWith(start),
      )
    )
      db.prepare(sql as string).run();
}

/**
 * Put a whole backup in place on a new server: content, people, roles and passkeys too, unlike a
 * restore. Only where there's no content yet and the site isn't running. Nobody is signed in
 * afterwards, and old invites and keys for outside tools don't come back. `secret` is the one that the
 * new server has.
 */
export async function recoverSite(dataDir: string, backup: string, secret: string): Promise<void> {
  const site = join(dataDir, "site.db");
  if (existsSync(site)) {
    const db = openDatabase(site);
    try {
      if (db.documents.any())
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
    for (const { name } of tablesThat("never")) db.exec(`DELETE FROM ${name}`);
    for (const [name, described] of Object.entries(tables))
      for (const [field, way] of Object.entries(fieldsOf(described)))
        if (way === "never") db.exec(`UPDATE ${inSql(name)} SET ${inSql(field)} = NULL`);
    new ActivitySeal(db, secret).moveHere();
    db.exec("PRAGMA journal_mode = DELETE");
  } finally {
    db.close();
  }
  if (existsSync(join(backup, "media"))) copyFiles(join(backup, "media"), join(dataDir, "media"));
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

/**
 * The fields of settings that a restore treats otherwise than their table: in a table that comes back
 * (`restored`), the ones to `keep` as they are now; in any other, the ones to `bring` back.
 */
function fieldsApart(
  restored: string[],
  unused: boolean,
): { name: string; keep: string; bring: string }[] {
  return Object.entries(tables).flatMap(([table, described]) => {
    const restoreFields = fieldsOf(described);
    if (!Object.keys(restoreFields).length) return [];
    const name = inSql(table);
    const back = restored.includes(name);
    const pick = (comes: boolean) =>
      Object.entries(restoreFields)
        .filter(([, way]) => (way === "replace" || (way === "members" && unused)) === comes)
        .map(([field]) => inSql(field))
        .join(", ");
    return [{ name, keep: back ? pick(false) : "", bring: back ? "" : pick(true) }];
  });
}

/** The tables that a restore treats in one of these ways. */
const tablesThat = (...ways: Restore[]) =>
  Object.entries(tables)
    .filter(([, { restore }]) => ways.includes(restore))
    .map(([name, { columns }]) => ({
      name: inSql(name),
      columns: Object.keys(columns).map(inSql).join(", "),
    }));

const fieldsOf = (described: object): Readonly<Record<string, Restore>> =>
  "restoreFields" in described ? (described.restoreFields as Record<string, Restore>) : {};
