import type { TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { Backups } from "../backups/backups.ts";
import { siteTheme } from "../extensions/versions.ts";
import { type Misfit, misfits, outdated, renameInRules, renames } from "../fit-content.ts";
import { Offsite } from "../offsite.ts";
import { Updates } from "../updates.ts";
import { Extensions } from "./extensions.ts";

/** Brings saved content along when a content type changes. */
const fitJob: Principal = {
  id: "system:types",
  kind: "system",
  name: "Content types",
  permissions: [
    { can: ["see", "write"], tables: ["backups"], fields: ["all"], whose: "any", if: true },
  ],
};

/** Backups and new versions, and fitting content to changed types, which both can need. */
export abstract class BackupLayer extends Extensions {
  /** Copies of the whole site. */
  readonly backups = new Backups({
    ...this.lent(),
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
    ...this.lent(),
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
  readonly updates = new Updates(this.lent());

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
    if (changes.length && this.backups.on) this.backups.create(fitJob, "before-change");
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
    this.fitContent();
    this.db.exec("DELETE FROM search");
    this.indexAll();
    log();
    await this.extensions.changed("theme", siteTheme);
    for (const name of new Set(
      [...before, ...this.extensions.allActive("plugin")].map((v) => v.name),
    ))
      await this.extensions.changed("plugin", name);
    this.emitTags(["*"]);
  }
}
