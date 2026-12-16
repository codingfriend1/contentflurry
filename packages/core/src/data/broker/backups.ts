import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Principal } from "../../access/principal.ts";
import { olderVersion } from "../../content/design.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import {
  type BackupInfo,
  type BackupReason,
  backupPath,
  backupSpace,
  createBackup,
  listBackups,
  pruneBackups,
  restoreBackup,
  unpackDatabase,
} from "../backups.ts";
import { type Misfit, misfits, outdated, renameInRules, renames } from "../fit-content.ts";
import type { NewRelease, UpdateCheck } from "../updates.ts";
import { Extensions } from "./extensions.ts";

/** Brings saved content along when a content type changes. */
const fitJob: Principal = {
  id: "system:types",
  kind: "system",
  name: "Content types",
  sentences: [{ can: "manage", on: "backups" }],
};

/** Takes the daily automatic backup. */
const backupJob: Principal = {
  id: "system:backups",
  kind: "system",
  name: "Automatic backups",
  sentences: [{ can: "manage", on: "backups" }],
};

/** Backups and restoring, fitting content to changed types, and looking for new versions. */
export abstract class Backups extends Extensions {
  /**
   * Back up the database and media now. Automatic backups run as the system principal. Old automatic
   * ones are cleared out, except `inUse`.
   */
  backup(p: Principal, reason: BackupReason = "manual", inUse?: string): BackupInfo {
    this.require(p, "manage", "backups", "back up the site");
    const info = createBackup(this.db, this.backupDirs(), reason, this.clock());
    this.audit(
      p,
      "site.backup",
      `backup:${info.name}`,
      `Backed up the site (${info.documents} documents, ${info.mediaFiles} files)`,
    );
    if (reason !== "manual") pruneBackups(this.backupDirs().backupDir, inUse);
    return info;
  }

  /**
   * Bring what's saved in line with the types in the site's settings file: a field that says
   * `renamedFrom` gets what was under its old name, and a value that only needs another shape gets
   * it (D-135). It backs up the site first. Returns how many items changed. Called at start and
   * after a restore, and does nothing when the types are the same as last time.
   */
  fitContent(): number {
    const own = Object.fromEntries(this.ownTypes.map((t) => [t, this.typeDef(t)] as const));
    const shape = JSON.stringify(
      Object.entries(own).map(([t, def]) => [
        t,
        Object.entries(def.fields).map(([n, f]) => [
          n,
          f.kind,
          "many" in f && f.many,
          f.renamedFrom,
        ]),
      ]),
    );
    const seen = this.db.prepare("SELECT shape FROM fitted_types WHERE id = 1").get() as
      | { shape: string }
      | undefined;
    if (seen?.shape === shape) return 0;
    const changes = Object.entries(own).flatMap(([t, def]) => outdated(this.db, t, def));
    if (changes.length && this.backupDir) this.backup(fitJob, "before-change");
    const items = new Set(changes.map((c) => c.documentId)).size;
    this.tx(() => {
      for (const { id, documentId, data } of changes) {
        this.db.prepare("UPDATE versions SET data = ? WHERE id = ?").run(JSON.stringify(data), id);
        this.db.prepare("DELETE FROM refs WHERE from_version_id = ?").run(id);
        this.insertRefs(documentId, id, data);
      }
      for (const [t, def] of Object.entries(own)) {
        const names = new Map(renames(def));
        if (names.size) renameInRules(this.db, t, names);
      }
      this.db.prepare("INSERT OR REPLACE INTO fitted_types (id, shape) VALUES (1, ?)").run(shape);
      if (items)
        this.audit(
          fitJob,
          "types.fit",
          "types",
          `Moved what ${items} ${items === 1 ? "item" : "items"} had to the content types' new fields`,
        );
    });
    if (items) this.emitTags(["*"]);
    return items;
  }

  /** What's saved and has no place in the site's types any more, for whoever manages the site. */
  misfits(p: Principal): Misfit[] {
    this.runsSite(p, "see what doesn't fit the site's content types");
    const own = Object.fromEntries(this.ownTypes.map((t) => [t, this.typeDef(t)] as const));
    return misfits(this.db, own, new Set(Object.keys(this.types)));
  }

  backups(p: Principal): BackupInfo[] {
    this.require(p, "manage", "backups", "see the site's backups");
    return listBackups(this.backupDirs().backupDir);
  }

  /** The disk space all backups add, in bytes. */
  backupSpace(p: Principal): number {
    this.require(p, "manage", "backups", "see the site's backups");
    return backupSpace(this.backupDirs());
  }

  /** Take the daily backup if the newest one is a day old or more. Returns it, or null if none was due. */
  backupIfDue(): BackupInfo | null {
    if (!this.backupDir) return null;
    try {
      const last = listBackups(this.backupDir)[0]?.createdAt;
      if (last && this.clock().getTime() - Date.parse(last) < 86_400_000) return null;
      const info = this.backup(backupJob, "daily");
      this.backupFailing = false;
      return info;
    } catch (err) {
      // It's tried again every hour, so only the first failure is worth a message.
      if (!this.backupFailing) {
        this.notify("site.backup_failed", {});
        this.tellOwner("problem", {
          subject: "The daily backup didn't work",
          text: "Your site couldn't make today's backup. It tries again every hour. Open Backups to make one yourself and see what's wrong.",
          path: "/admin/backups",
        });
      }
      this.backupFailing = true;
      throw err;
    }
  }

  /**
   * Put the site back as it was in a backup. A backup of the current state is taken first, so a
   * restore can itself be undone. Never available to AI agents, whatever their roles say.
   */
  restore(p: Principal, name: string): Promise<BackupInfo> {
    // One at a time: a second one waits, so each has its own copy to go back to.
    const next = this.restoring.then(() => this.restoreNow(p, name));
    this.restoring = next.catch(() => {});
    return next;
  }

  private restoring: Promise<unknown> = Promise.resolve();

  private async restoreNow(p: Principal, name: string): Promise<BackupInfo> {
    this.requireConfirmed(p, "manage", "backups", "restore a backup");
    const dirs = this.backupDirs();
    const unpacked = join(dirs.backupDir, ".restoring.db");
    let safety: BackupInfo;
    let pluginsBefore: Set<string>;
    try {
      // First, because it takes a moment in which the site can still change. The rest happens at once,
      // so the copy of the site as it was misses nothing.
      await unpackDatabase(backupPath(dirs.backupDir, name), unpacked);
      safety = this.backup(p, "before-restore", name);
      pluginsBefore = new Set(this.activePluginVersions().map((v) => v.name));
      restoreBackup(this.db, dirs, name, unpacked);
    } finally {
      for (const f of [unpacked, `${unpacked}-wal`, `${unpacked}-shm`]) rmSync(f, { force: true });
    }
    // What was in the trash back then gets its full time again, instead of going within the hour.
    this.db
      .prepare("UPDATE documents SET deleted_at = ? WHERE deleted_at IS NOT NULL")
      .run(this.now());
    this.prefixes = null;
    this.repeatErasures();
    this.setPluginTypes(Object.fromEntries(this.pluginDefs));
    this.fitContent();
    this.db.exec("DELETE FROM search");
    this.indexAll();
    this.audit(
      p,
      "site.restore",
      `backup:${name}`,
      `Restored the backup from ${name}; the state before is backup ${safety.name}`,
    );
    for (const listener of this.themeListeners) listener(this.activeTheme());
    const active = this.activePluginVersions();
    for (const name of new Set([...pluginsBefore, ...active.map((v) => v.name)])) {
      const version = active.find((v) => v.name === name) ?? null;
      for (const listener of this.pluginListeners) await listener(name, version);
    }
    this.emitTags(["*"]);
    return safety;
  }

  // ---------- new versions of ContentFlurry (D-098) ----------

  /** Whether the site looks for new versions, and what it found last. */
  updateCheck(p: Principal): UpdateCheck {
    this.runsSite(p, "see updates");
    const row = this.db
      .prepare("SELECT wanted, checked_at, latest, problem FROM update_check WHERE id = 1")
      .get() as
      | {
          wanted: number | null;
          checked_at: string | null;
          latest: string | null;
          problem: string | null;
        }
      | undefined;
    return {
      wanted: row?.wanted == null ? null : row.wanted === 1,
      checkedAt: row?.checked_at ?? null,
      latest: row?.latest ? (JSON.parse(row.latest) as NewRelease) : null,
      problem: row?.problem ?? null,
    };
  }

  setUpdateCheck(p: Principal, wanted: boolean): void {
    this.runsSite(p, "choose whether to check for new versions");
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO update_check (id, wanted) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET wanted = excluded.wanted",
        )
        .run(wanted ? 1 : 0);
      this.audit(
        p,
        "updates.check",
        "updates",
        wanted ? "Turned on checking for new versions" : "Turned off checking for new versions",
      );
    });
  }

  /** Whether this person may install `version`, which has to be the one npm last offered. */
  mayUpdate(p: Principal, version: string, running: string): void {
    this.runsSite(p, "update ContentFlurry");
    this.require(p, "manage", "backups", "update ContentFlurry");
    this.confirmed(p, "update ContentFlurry");
    const latest = this.updateCheck(p).latest;
    if (latest?.version !== version || !olderVersion(running, version))
      throw new ContentFlurryError("CF-UPD003", {
        reason: `ContentFlurry ${version} isn't the newest version this site knows of`,
      });
    if (latest.node && olderVersion(process.versions.node, latest.node))
      throw new ContentFlurryError("CF-UPD003", {
        reason: `it needs Node.js ${latest.node} or newer, and this server has ${process.versions.node}`,
      });
    this.audit(
      p,
      "updates.install",
      "updates",
      `Started the update from ContentFlurry ${running} to ${version}`,
    );
  }

  /** When the site last looked (0 for never), or null if nobody asked it to. For the site itself. */
  updateCheckDue(): number | null {
    const row = this.db.prepare("SELECT wanted, checked_at FROM update_check WHERE id = 1").get() as
      | { wanted: number | null; checked_at: string | null }
      | undefined;
    if (row?.wanted !== 1) return null;
    return row.checked_at ? Date.parse(row.checked_at) : 0;
  }

  /** Remember what a look found. After one that didn't work, what was found before stays. */
  keepUpdateCheck(found: NewRelease | { problem: string }): void {
    const save = (set: string, ...values: (string | null)[]) => {
      this.db.exec("INSERT OR IGNORE INTO update_check (id) VALUES (1)");
      this.db.prepare(`UPDATE update_check SET ${set} WHERE id = 1`).run(...values);
    };
    if ("problem" in found) save("problem = ?", found.problem);
    else save("latest = ?, checked_at = ?, problem = NULL", JSON.stringify(found), this.now());
  }

  /** Where a backup fetched from storage goes, for someone who may restore it. */
  backupFolder(p: Principal): { backupDir: string; mediaDir: string | undefined } {
    this.requireConfirmed(p, "manage", "backups", "restore a backup");
    return this.backupDirs();
  }

  private backupDirs(): { backupDir: string; mediaDir: string | undefined } {
    if (!this.backupDir) throw new Error("This site has no backup folder configured.");
    return { backupDir: this.backupDir, mediaDir: this.mediaDir };
  }
}
