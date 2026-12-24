import type { Principal } from "../../access/principal.ts";
import { Backups } from "../backups/backups.ts";
import { commentType } from "../comment-store.ts";
import { purgeDocuments, scrubPerson } from "../erase.ts";
import { NpmPackages } from "../extensions/npm.ts";
import { PluginCalls, PluginServices } from "../extensions/plugin-services.ts";
import { Plugins } from "../extensions/plugins.ts";
import { ExtensionVersions, siteTheme } from "../extensions/versions.ts";
import { Widgets } from "../extensions/widgets.ts";
import { Fitting } from "../fit-content.ts";
import { Images, removeImageFiles, unusedImagesBy } from "../images/images.ts";
import { ShownImages } from "../images/shown-images.ts";
import { Fields } from "../kinds/fields.ts";
import { Kinds, usual } from "../kinds/kinds.ts";
import type { KindHost } from "../kinds/known.ts";
import { LinkedChoices } from "../kinds/linked-choices.ts";
import { Moving } from "../kinds/moving.ts";
import { PluginKinds } from "../kinds/plugin-kinds.ts";
import { Offsite } from "../offsite.ts";
import { Staff } from "../staff/staff.ts";
import { Updates } from "../updates.ts";
import { Documents } from "./documents.ts";
import { trashCutoff, trashJob } from "./helpers.ts";

/**
 * The subjects that stand on their own and need content to be written first: images, staff, themes
 * and plugins, backups, and the kinds of content. Each is built in this order, since a later one can
 * be given an earlier one.
 */
export abstract class Subjects extends Documents {
  // The image library, which changes pages too, and emptying the trash of both.
  readonly images = new Images({
    ...this.context(),
    dir: this.mediaDir,
    shown: new ShownImages({
      ...this.context(),
      version: () => `${this.dataVersion()}:${this.changes}`,
      isCollected: (type) => this.collectedTypes.has(type),
      withoutSensitive: (type, data) =>
        this.sensitiveIn(type).length
          ? JSON.stringify(this.withoutSensitive(type, JSON.parse(data)))
          : data,
    }),
    forgetShown: () => void this.changes++,
    changed: (tags) => this.emitTags(tags),
    notify: (event, about) => this.notify(event, about),
    holds: (...asked) => this.holds(...asked),
    may: (...asked) => this.may(...asked),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    row: (id) => this.row(id),
    versionData: (version) => this.versionData(version),
    titleOf: (type) => this.titleOf(type),
    one: (type) => this.one(type),
    typeDef: (type) => this.typeDef(type),
    checkFull: (type, data) => void this.validate(type, this.known(type, data), "full"),
    updateDraft: (...change) => this.updateDraft(...change),
    publish: (p, id) => this.publish(p, id),
    discardDraft: (p, id) => this.discardDraft(p, id),
  });

  /** Delete what has been in the trash for `trashDays`. Returns how many went. */
  pruneTrash(): number {
    // Removed comments go on their own (`comments.prune`).
    const rows = this.db.documents
      .find({ deletedAt: { $lt: trashCutoff(this.now()) }, type: { $ne: "comments" } })
      .all();
    if (rows.length) this.purgeRows(trashJob, rows);
    const plain = this.plain.prune(trashCutoff(this.now()));
    return rows.length + plain + this.images.pruneTrash();
  }

  // Staff, with what they made here.
  /** The people who run the site. */
  readonly staff = new Staff({
    ...this.staffHost(),
    keepActivityDays: this.keepActivityDays,
    mayPlugin: (p, verb) => this.mayPlugin(p, verb),
    emailOwner: (p, { subject, text }) => this.mailFromPlugin(p, subject, text),
    emailEach: (p, people, message) => this.mailEach(p, people, message),
    readable: (p, item, version) =>
      this.visible(this.fieldsOf(p, item).read, this.versionData(version)),
    titleIn: (version, type) => {
      const data = this.versionData(version);
      return String(data[this.types[type]?.titleField ?? "title"] ?? data.name ?? type);
    },
    whereUsed: (id) => this.whereUsed(id),
    unusedImagesOf: (person) => unusedImagesBy(this.db, person),
    removeImageFiles: (ids) => removeImageFiles(this.mediaDir, ids),
    itemChanged: (type, id) => this.emit(type, id),
    rewriteLog: (change) => this.activitySeal.rewrite(change),
  });

  /** Refuse a plugin the owner hasn't let read or email staff. */
  protected abstract mayPlugin(p: Principal, verb: "read" | "email"): void;

  /** A restored backup can be older than an erasure, so every erasure is applied again. */
  protected repeatErasures(): void {
    const rows = this.db.erasures.all();
    for (const r of rows) {
      const images = r.media;
      this.tx(() => {
        purgeDocuments(this.db, r.documents);
        for (const m of images) this.db.media.find({ id: m }).remove();
        this.activitySeal.rewrite(() =>
          scrubPerson(this.db, r.principalId, r.placeholder, this.now()),
        );
      });
      removeImageFiles(this.mediaDir, images);
    }
  }

  // Themes and plugins.
  /** The versions of the theme and the plugins. */
  readonly extensions = new ExtensionVersions({
    ...this.context(),
    notify: (event, about) => this.notify(event, about),
    changed: (tags) => this.emitTags(tags),
  });

  /** Themes and plugins on npm. */
  readonly npm = new NpmPackages({
    ...this.context(),
    clock: () => this.clock(),
    versions: this.extensions,
  });

  /** What the owner lets each plugin do. */
  readonly plugins = new Plugins({
    ...this.context(),
    versions: this.extensions,
    ownerMail: this.ownerMail,
    may: (p, verb, on) => this.may(p, verb, on),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    changed: (tags) => this.emitTags(tags),
    roleExists: (id) => this.roles.exists(id),
  });

  /** The outside services plugins contact. */
  readonly pluginServices = new PluginServices(this.context());

  /** The requests plugins made. */
  readonly pluginCalls = new PluginCalls(this.context());

  /** Where the owner put plugins' widgets. */
  readonly widgets = new Widgets({
    ...this.context(),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    changed: (tags) => this.emitTags(tags),
  });

  // Backups and new versions, and fitting content to changed types, which both can need.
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

  // The kinds of content there are, and their fields.
  private readonly kindHost: KindHost = {
    ...this.context(),
    known: {
      types: this.types,
      own: new Map(usual.map((type) => [type, this.types[type]?.fields ?? {}])),
      made: this.made,
      plugin: this.pluginDefs,
      collected: this.collectedTypes,
      removed: this.removedFields,
      usualPrefixes: this.usualPrefixes,
      validators: this.validators,
    },
    holdsAny: (type) => this.db.documents.find({ type }).any() || this.plain.holdsAny(type),
    typeDef: (type) => this.typeDef(type),
    one: (type) => this.one(type),
    titleOf: (type) => this.titleOf(type),
    changed: (tags) => this.emitTags(tags),
    indexAll: (types) => this.search.indexAll(types),
    addressed: (type, def) => this.addressed(type, def),
    chosenPrefixes: () => this.chosenPrefixes(),
    forgetPrefixes: () => {
      this.prefixes = null;
    },
  };

  /** Fields the site added. */
  readonly fields: Fields = new Fields({
    ...this.kindHost,
    called: (type) => this.kinds.called(type),
    sensitiveIn: (type) => this.sensitiveIn(type),
    liveChanged: () => {
      this.changes++;
      this.plain.settle();
    },
  });

  /** Kinds of content the site made, and what it calls the others. */
  readonly kinds: Kinds = new Kinds({
    ...this.kindHost,
    fields: this.fields,
    backups: this.backups,
    erase: (run) => this.erase(run),
    livePath: (id) => this.livePath(id),
    trashed: (row, path) => this.notifyContent("content.trashed", row, path),
  });

  private readonly kindsHost = { ...this.kindHost, kinds: this.kinds, fields: this.fields };

  /** Kinds of content plugins bring. */
  readonly pluginKinds = new PluginKinds({
    ...this.kindsHost,
    checkNames: (type, def) => this.checkNames(type, def),
  });

  /** Moving what's in one kind to another. */
  readonly moving = new Moving({
    ...this.kindsHost,
    backups: this.backups,
    defaultLocale: this.defaultLocale,
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    versionData: (id) => this.versionData(id),
    insertRefs: (...ref) => this.insertRefs(...ref),
  });

  /** Giving the choices of a field a kind of their own. */
  readonly linkedChoices = new LinkedChoices({
    ...this.kindsHost,
    defaultLocale: this.defaultLocale,
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    choices: (p, type) => this.choices(p, type),
    createDraft: (p, type, data) => this.createDraft(p, type, data),
    publish: (p, id) => this.publish(p, id),
  });

  /** Have the kinds of content and the fields that are saved now. */
  protected applyKinds(): void {
    this.kinds.apply();
    this.pluginKinds.set(Object.fromEntries(this.pluginDefs));
    this.fields.apply();
  }
}
