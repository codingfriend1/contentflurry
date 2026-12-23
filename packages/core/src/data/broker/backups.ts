import { Backups } from "../backups/backups.ts";
import { commentType } from "../comment-store.ts";
import { siteTheme } from "../extensions/versions.ts";
import { Fitting } from "../fit-content.ts";
import { Offsite } from "../offsite.ts";
import { Updates } from "../updates.ts";
import { Extensions } from "./extensions.ts";

/** Backups and new versions, and fitting content to changed types, which both can need. */
export abstract class BackupLayer extends Extensions {
  /** Copies of the whole site. */
  readonly backups = new Backups({
    ...this.context(),
    dirs: { backupDir: this.backupDir, mediaDir: this.mediaDir },
    clock: () => this.clock(),
    failed: () => {
      this.notify("site.backup_failed", {});
      this.ownerMail.tell("problem", {
        subject: "The daily backup didn't work",
        text: "Your site couldn't make today's backup. It tries again every hour. Open Backups to make one yourself and see what's wrong.",
        path: "/admin/backups",
      });
    },
    replace: (swap, log) => this.replaceDatabase(swap, log),
  });

  /** Where copies of backups are sent. */
  readonly offsite = new Offsite({
    ...this.context(),
    backupDir: this.backupDir,
    failing: (problem) => {
      this.notify("site.backup_failed", {});
      this.ownerMail.tell("problem", {
        subject: "A backup couldn't be sent off your server",
        text: `${problem}. Your site tries again every hour, and still keeps its own backups. Open Backups to check the settings.`,
        path: "/admin/backups",
      });
    },
  });

  /** New versions of ContentFlurry. */
  readonly updates = new Updates(this.context());

  /** Saved content brought in line with changed content types. */
  readonly fitting = new Fitting({
    ...this.context(),
    // The site's own types: from its settings file, or made here.
    settled: () =>
      Object.fromEntries(
        [...this.ownTypes, ...this.made].map((t) => [t, this.typeDef(t)] as const),
      ),
    // Comments are items too, kept by `Comments` rather than as a type of the site (D-251).
    known: () => new Set([...Object.keys(this.types), commentType]),
    removedByOwner: (type, field) => this.removedFields.get(type)?.has(field) ?? false,
    backUp: (p) => {
      if (this.backups.on) this.backups.create(p, "before-change");
    },
    insertRefs: (documentId, versionId, data) => this.insertRefs(documentId, versionId, data),
    emitTags: (tags) => this.emitTags(tags),
  });

  /** Have the kinds of content and the fields that are saved now. */
  protected abstract applyKinds(): void;

  /** Put another database in this one's place, and bring the rest of the site in line with it. */
  private async replaceDatabase(swap: () => void, log: () => void): Promise<void> {
    const before = this.extensions.allActive("plugin");
    swap();
    // What was in the trash back then gets its full time again, instead of going within the hour.
    this.db.documents.find({ deletedAt: { $exists: true } }).set({ deletedAt: this.now() });
    this.prefixes = null;
    this.repeatErasures();
    this.applyKinds();
    this.fitting.apply();
    this.db.exec("DELETE FROM search");
    this.search.indexAll();
    log();
    await this.extensions.changed("theme", siteTheme);
    for (const name of new Set(
      [...before, ...this.extensions.allActive("plugin")].map((v) => v.name),
    ))
      await this.extensions.changed("plugin", name);
    this.emitTags(["*"]);
  }
}
