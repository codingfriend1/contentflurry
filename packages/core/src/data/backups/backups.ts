import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Principal } from "../../access/principal.ts";
import type { BrokerHost } from "../members.ts";
import {
  type BackupDirs,
  type BackupInfo,
  type BackupReason,
  backupPath,
  backupSpace,
  createBackup,
  listBackups,
  pruneBackups,
  restoreBackup,
  unpackDatabase,
} from "./files.ts";

/** Takes the daily automatic backup. */
const backupJob: Principal = {
  id: "system:backups",
  kind: "system",
  name: "Automatic backups",
  permissions: [
    { can: ["see", "write"], tables: ["backups"], fields: ["all"], whose: "any", if: true },
  ],
};

interface BackupHost extends BrokerHost {
  /** Without a folder for them, a site can't make any. */
  dirs: { backupDir: string | undefined; mediaDir: string | undefined };
  clock(): Date;
  /** Tell the owner and webhooks that the daily one didn't work. */
  failed(): void;
  /** Run `swap`, which replaces the whole database, and bring the rest of the site in line with it. */
  replace(swap: () => void, log: () => void): Promise<void>;
}

/** Copies of the whole site: its database and images. */
export class Backups {
  private failing = false;
  private restoring: Promise<unknown> = Promise.resolve();
  private readonly host: BackupHost;

  constructor(host: BackupHost) {
    this.host = host;
  }

  /** Whether this site has somewhere to keep them. */
  get on(): boolean {
    return Boolean(this.host.dirs.backupDir);
  }

  /** All of them, newest first. */
  find(p: Principal): BackupInfo[] {
    this.host.allow(p, { can: "see", table: "backups", to: "see the site's backups" });
    return listBackups(this.dirs().backupDir);
  }

  /** The disk space they all add, in bytes. */
  space(p: Principal): number {
    this.host.allow(p, { can: "see", table: "backups", to: "see the site's backups" });
    return backupSpace(this.dirs());
  }

  /**
   * Back up the database and images now. Automatic backups run as the system principal. Old automatic
   * ones are cleared out, except `inUse`.
   */
  create(p: Principal, reason: BackupReason = "manual", inUse?: string): BackupInfo {
    this.host.allow(p, { can: "write", table: "backups", to: "back up the site" });
    const info = createBackup(this.host.db, this.dirs(), reason, this.host.clock());
    this.host.audit(
      p,
      "site.backup",
      `backup:${info.name}`,
      `Backed up the site (${info.documents} documents, ${info.mediaFiles} files)`,
    );
    if (reason !== "manual") pruneBackups(this.dirs().backupDir, inUse);
    return info;
  }

  /** Take the daily one if the newest is a day old or more. Gives it, or null if none was due. */
  createDue(): BackupInfo | null {
    const { backupDir } = this.host.dirs;
    if (!backupDir) return null;
    try {
      const last = listBackups(backupDir)[0]?.createdAt;
      if (last && this.host.clock().getTime() - Date.parse(last) < 86_400_000) return null;
      const info = this.create(backupJob, "daily");
      this.failing = false;
      return info;
    } catch (err) {
      // It's tried again every hour, so only the first failure is worth a message.
      if (!this.failing) this.host.failed();
      this.failing = true;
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

  private async restoreNow(p: Principal, name: string): Promise<BackupInfo> {
    const dirs = this.folder(p);
    const unpacked = join(dirs.backupDir, ".restoring.db");
    try {
      // First, because it takes a moment in which the site can still change. The rest happens at once,
      // so the copy of the site as it was misses nothing.
      await unpackDatabase(backupPath(dirs.backupDir, name), unpacked);
      const safety = this.create(p, "before-restore", name);
      await this.host.replace(
        () => restoreBackup(this.host.db, dirs, name, unpacked),
        () =>
          this.host.audit(
            p,
            "site.restore",
            `backup:${name}`,
            `Restored the backup from ${name}; the state before is backup ${safety.name}`,
          ),
      );
      return safety;
    } finally {
      for (const f of [unpacked, `${unpacked}-wal`, `${unpacked}-shm`]) rmSync(f, { force: true });
    }
  }

  /** Where one fetched from storage goes, for someone who may restore it. */
  folder(p: Principal): BackupDirs {
    this.host.allow(p, { can: "write", table: "backups", to: "restore a backup", confirm: true });
    return this.dirs();
  }

  private dirs(): BackupDirs {
    const { backupDir, mediaDir } = this.host.dirs;
    if (!backupDir) throw new Error("This site has no backup folder configured.");
    return { backupDir, mediaDir };
  }
}
