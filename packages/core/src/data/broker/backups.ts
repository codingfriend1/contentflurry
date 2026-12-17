import { rmSync } from "node:fs";
import { join } from "node:path";
import type { TypeDef } from "@contentflurry/schema";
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
import { Extensions, siteTheme } from "./extensions.ts";
import type { ExtensionVersion } from "./types.ts";

/** Brings saved content along when a content type changes. */
const fitJob: Principal = {
  id: "system:types",
  kind: "system",
  name: "Content types",
  permissions: [
    { can: ["see", "write"], tables: ["backups"], fields: ["all"], whose: "any", if: true },
  ],
};

/** Takes the daily automatic backup. */
const backupJob: Principal = {
  id: "system:backups",
  kind: "system",
  name: "Automatic backups",
  permissions: [
    { can: ["see", "write"], tables: ["backups"], fields: ["all"], whose: "any", if: true },
  ],
};

/** Backups and restoring, fitting content to changed types, and looking for new versions. */
export abstract class Backups extends Extensions {
  /**
   * Back up the database and media now. Automatic backups run as the system principal. Old automatic
   * ones are cleared out, except `inUse`.
   */
  backup(p: Principal, reason: BackupReason = "manual", inUse?: string): BackupInfo {
    this.allow(p, { can: "write", table: "backups", to: "back up the site" });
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

  /** The types whose content is the site's own: from its settings file, or made here. */
  private settledTypes(): Record<string, TypeDef> {
    return Object.fromEntries(
      [...this.ownTypes, ...this.made, ...this.adopted].map((t) => [t, this.typeDef(t)] as const),
    );
  }

  /**
   * Bring what's saved in line with the types in the site's settings file, and those made here, which
   * a plugin may describe now: a field that says `renamedFrom` gets what was under its old name, and a
   * value that only needs another shape gets it (D-135). It backs up the site first. Returns how many
   * items changed. Called at start and after a restore, and does nothing when the types are the same as
   * last time.
   */
  fitContent(): number {
    const own = this.settledTypes();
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
    const seen = this.db.fittedTypes.get();
    if (seen?.shape === shape) return 0;
    const changes = Object.entries(own).flatMap(([t, def]) => outdated(this.db, t, def));
    if (changes.length && this.backupDir) this.backup(fitJob, "before-change");
    const items = new Set(changes.map((c) => c.documentId)).size;
    this.tx(() => {
      for (const { id, documentId, data } of changes) {
        this.db.versions.find({ id }).set({ data });
        this.db.refs.find({ fromVersionId: id }).remove();
        this.insertRefs(documentId, id, data);
      }
      for (const [t, def] of Object.entries(own)) {
        const names = new Map(renames(def));
        if (names.size) renameInRules(this.db, t, names);
      }
      this.db.fittedTypes.save({ shape });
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
    this.allow(p, {
      can: "see",
      table: "settings",
      to: "see what doesn't fit the site's content types",
      person: true,
    });
    // What was in a field they removed themselves is no surprise.
    return misfits(this.db, this.settledTypes(), new Set(Object.keys(this.types))).filter(
      ({ type, field }) => !field || !this.removedFields.get(type)?.has(field),
    );
  }

  backups(p: Principal): BackupInfo[] {
    this.allow(p, { can: "see", table: "backups", to: "see the site's backups" });
    return listBackups(this.backupDirs().backupDir);
  }

  /** The disk space all backups add, in bytes. */
  backupSpace(p: Principal): number {
    this.allow(p, { can: "see", table: "backups", to: "see the site's backups" });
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
    this.allow(p, { can: "write", table: "backups", to: "restore a backup", confirm: true });
    const dirs = this.backupDirs();
    const unpacked = join(dirs.backupDir, ".restoring.db");
    let safety: BackupInfo;
    let before: ExtensionVersion[];
    try {
      // First, because it takes a moment in which the site can still change. The rest happens at once,
      // so the copy of the site as it was misses nothing.
      await unpackDatabase(backupPath(dirs.backupDir, name), unpacked);
      safety = this.backup(p, "before-restore", name);
      before = this.activeVersions("plugin");
      restoreBackup(this.db, dirs, name, unpacked);
    } finally {
      for (const f of [unpacked, `${unpacked}-wal`, `${unpacked}-shm`]) rmSync(f, { force: true });
    }
    // What was in the trash back then gets its full time again, instead of going within the hour.
    this.db.documents.find({ deletedAt: { $exists: true } }).set({ deletedAt: this.now() });
    this.prefixes = null;
    this.repeatErasures();
    this.applyTypes();
    this.setPluginTypes(Object.fromEntries(this.pluginDefs));
    this.applyFields();
    this.fitContent();
    this.db.exec("DELETE FROM search");
    this.indexAll();
    this.audit(
      p,
      "site.restore",
      `backup:${name}`,
      `Restored the backup from ${name}; the state before is backup ${safety.name}`,
    );
    await this.versionChanged("theme", siteTheme);
    for (const name of new Set([...before, ...this.activeVersions("plugin")].map((v) => v.name)))
      await this.versionChanged("plugin", name);
    this.emitTags(["*"]);
    return safety;
  }

  // ---------- new versions of ContentFlurry (D-098) ----------

  /** Whether the site looks for new versions, and what it found last. */
  updateCheck(p: Principal): UpdateCheck {
    this.allow(p, { can: "see", table: "settings", to: "see updates", person: true });
    const row = this.db.updateCheck.get();
    return {
      wanted: row?.wanted ?? null,
      checkedAt: row?.checkedAt ?? null,
      latest: row?.latest ? (JSON.parse(row.latest) as NewRelease) : null,
      problem: row?.problem ?? null,
    };
  }

  setUpdateCheck(p: Principal, wanted: boolean): void {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "choose whether to check for new versions",
      person: true,
    });
    this.change(() => {
      this.db.updateCheck.save({ ...this.db.updateCheck.get(), wanted });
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
    this.allow(p, { can: "write", table: "settings", to: "update ContentFlurry", person: true });
    this.allow(p, { can: "write", table: "backups", to: "update ContentFlurry", confirm: true });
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
    const row = this.db.updateCheck.get();
    if (!row?.wanted) return null;
    return row.checkedAt ? Date.parse(row.checkedAt) : 0;
  }

  /** Remember what a look found. After one that didn't work, what was found before stays. */
  keepUpdateCheck(found: NewRelease | { problem: string }): void {
    this.db.updateCheck.save({
      ...this.db.updateCheck.get(),
      ...("problem" in found
        ? found
        : { latest: JSON.stringify(found), checkedAt: this.now(), problem: null }),
    });
  }

  /** Where a backup fetched from storage goes, for someone who may restore it. */
  backupFolder(p: Principal): { backupDir: string; mediaDir: string | undefined } {
    this.allow(p, { can: "write", table: "backups", to: "restore a backup", confirm: true });
    return this.backupDirs();
  }

  private backupDirs(): { backupDir: string; mediaDir: string | undefined } {
    if (!this.backupDir) throw new Error("This site has no backup folder configured.");
    return { backupDir: this.backupDir, mediaDir: this.mediaDir };
  }
}
