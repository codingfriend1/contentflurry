import { type ContentType, startingData } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { slugify } from "../../content/slugify.ts";
import { wordsFor } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { History } from "../history.ts";
import { ItemOrder } from "../item-order.ts";
import { oneLine } from "../mail.ts";
import { buildPath, freeSlug } from "../paths.ts";
import { allSaid, PublishStopped } from "../plugin-jobs.ts";
import { Publishing } from "../rules/publishing.ts";
import { Rules } from "../rules/rules.ts";
import { Scheduling } from "../scheduling.ts";
import { Sharing } from "../sharing.ts";
import { announce } from "../subscribers.ts";
import { Trash } from "../trash.ts";
import { dateField, minutes, originOf, scheduler, uuidv7 } from "./helpers.ts";
import { Search } from "./search.ts";
import type { Data, Doc, DocRow } from "./types.ts";

/** The message on versions the admin saves on its own while someone writes. */
export const autosaveMessage = "Autosaved";

function slugOf(def: ContentType, data: Data): string | null {
  return def.fields.slug && typeof data.slug === "string" ? data.slug : null;
}

/** An empty slug is none, so the item gets one from its title. */
const emptySlugOut = ({ slug, ...rest }: Data): Data => (slug ? { ...rest, slug } : rest);

/** Writing content: drafts, versions, and publishing now or later. */
export abstract class Documents extends Search {
  /** What has to be right first (D-155). */
  readonly rules = new Rules({
    ...this.context(),
    ...this.forPublishing(),
    types: this.types,
    siteUrl: this.siteUrl,
    roles: this.roles,
    reading: this,
    withoutSensitive: (type, data) => this.withoutSensitive(type, data),
  });

  /** What plugins say about it (D-113), and what didn't go as planned. */
  readonly publishing = new Publishing({
    ...this.context(),
    ...this.forPublishing(),
    ownerMail: this.ownerMail,
    pluginJobs: this.pluginJobs,
    isCollected: (type) => this.collectedTypes.has(type),
  });

  /** Every version of each item. */
  readonly history = new History({
    ...this.context(),
    types: this.types,
    keepVersions: this.keepVersions,
    one: (type) => this.one(type),
    row: (id) => this.row(id),
    notPlain: (id, what) => this.notPlain(id, what),
    fieldsOf: (p, row) => this.decisions.fieldsOf(p, row),
    visible: (read, data) => this.visible(read, data),
    withoutRemoved: (type, data) => this.withoutRemoved(type, data),
    versionData: (...which) => this.versionData(...which),
    versionCreatedAt: (id) => this.versionCreatedAt(id),
    changed: (...versions) => this.changed(...versions),
    updateDraft: (...change) => this.updateDraft(...change),
    insertRefs: (...ref) => this.insertRefs(...ref),
  });

  /** Who can open an item besides what their role gives. */
  readonly sharing = new Sharing({
    ...this.context(),
    row: (id) => this.row(id),
    plainItem: (id) => this.plainItem(id),
    typeDef: (type) => this.typeDef(type),
    one: (type) => this.one(type),
    mayShare: (p, item) => this.decisions.mayShare(p, item),
    principal: (p) => this.principal(p),
    permissionsFor: (...asked) => this.decisions.permissionsFor(...asked),
    worker: (id) => this.worker(id),
    head: (p, id) => this.view(p, this.load(id, "head")),
    livePath: (id) => this.livePath(id),
    notifyContent: (...about) => this.notifyContent(...about),
    renameLinked: (id) => this.search.renameLinked(id),
    emit: (type, id) => this.emit(type, id),
  });

  /** The order of a type's items, put in by hand. */
  readonly order = new ItemOrder({
    ...this.context(),
    find: (...asked) => this.find(...asked),
    may: (...asked) => this.may(...asked),
    permissionsAbout: (...asked) => this.decisions.permissionsAbout(...asked),
    typeDef: (type) => this.typeDef(type),
    one: (type) => this.one(type),
    plural: (type) => this.plural(type),
    emitTags: (tags) => this.emitTags(tags),
  });

  /** What people deleted. */
  readonly trash = new Trash({
    ...this.context(),
    types: this.types,
    plain: this.plain,
    typeDef: (type) => this.typeDef(type),
    titleOf: (type) => this.titleOf(type),
    one: (type) => this.one(type),
    plainTypeOf: (id) => this.plainTypeOf(id),
    drafts: (type) => this.history.of(type),
    asKind: (...asked) => this.asKind(...asked),
    holds: (...asked) => this.decisions.holds(...asked),
    unlessRefused: (ask) => this.unlessRefused(ask),
    row: (id) => this.row(id),
    versionData: (id) => this.versionData(id),
    versionEditedAt: (id) => this.versionEditedAt(id),
    whereUsed: (id) => this.whereUsed(id),
    livePath: (id) => this.livePath(id),
    erase: (run) => this.erase(run),
    notifyContent: (...about) => this.notifyContent(...about),
    emit: (type, id) => this.emit(type, id),
    pruneImages: () => this.images.pruneTrash(),
  });

  private forPublishing() {
    return {
      holds: (p: Principal, op: Operation, table: string, record?: DocRow) =>
        this.decisions.holds(p, op, table, record),
      row: (id: string) => this.row(id),
      versionData: (id: string) => this.versionData(id),
      titleOf: (type: string) => this.titleOf(type),
      one: (type: string) => this.one(type),
      typeDef: (type: string) => this.typeDef(type),
    };
  }

  /** Publishing a draft at a set time. */
  readonly schedule = new Scheduling({
    ...this.context(),
    clock: () => this.clock(),
    row: (id) => this.row(id),
    load: (id, which) => this.load(id, which),
    view: (p, doc) => this.view(p, doc),
    one: (type) => this.one(type),
    collected: (type) => this.collectedTypes.has(type),
    holds: (p, op, on, doc) => this.decisions.holds(p, op, on, doc),
    rolesOf: (id) => this.roleAssignments.all(id),
    checkWaiting: (p, row) => this.checkWaiting(p, row),
    notifyContent: (event, row, path, more) => this.notifyContent(event, row, path, more),
    publish: (p, id) => this.publish(p, id),
    tellOwner: (message) => this.ownerMail.tell("problem", message),
  });

  createDraft(
    p: Principal,
    type: string,
    data: Data,
    /**
     * `by` is whose it is, when that isn't whoever makes it, and `editedAt` when it was last changed
     * before it came here. For an import, so only for who manages people.
     */
    options: { locale?: string; message?: string; by?: string; editedAt?: string } = {},
  ): Doc {
    if (this.plain.has(type)) {
      // Made by whoever makes it, now: it has no history to say otherwise.
      if (options.by || options.editedAt) this.noHistory(type, "earlier dates or other authors");
      return this.plain.create(p, type, data, {
        ...(options.locale ? { locale: options.locale } : {}),
      });
    }
    const def = this.typeDef(type);
    // Which of them it fits is checked below, once it's known what's in it.
    const can = this.decisions.makes(type);
    if (!this.may(p, can, type))
      this.allow(p, { can, table: type, to: `create ${this.one(type)} drafts` });
    this.checkRate(p, type);
    const given = this.validate(type, emptySlugOut({ ...startingData(def), ...data }), "draft");
    this.checkCreate(p, type, given);
    this.checkHtml(p, {}, given);
    const now = this.now();
    const id = uuidv7();
    const locale = options.locale ?? this.defaultLocale;
    const clean = this.withSlug(type, locale, given);
    const origin = originOf(p);
    if (options.by && options.by !== origin.createdBy) {
      this.allow(p, "make something for someone else");
      origin.createdBy = this.worker(options.by).id;
    }
    // Only an earlier time: history can't say something was written in the future.
    const edited = options.editedAt ? new Date(options.editedAt) : null;
    const editedAt =
      edited && !Number.isNaN(edited.getTime()) && edited.toISOString() < now
        ? edited.toISOString()
        : now;
    if (editedAt !== now) this.mayDate(p);
    this.change(() => {
      this.db.documents.add({
        id,
        type,
        locale,
        status: "draft",
        slug: this.slugFor(type, locale, clean),
        createdBy: origin.createdBy,
        agentId: origin.agentId ?? null,
        createdAt: now,
        updatedAt: now,
      });
      const versionId = this.history.of(type).start(id, clean, p.id, options.message ?? null);
      if (editedAt !== now) this.db.versions.find({ id: versionId }).set({ editedAt });
      this.audit(p, "content.create", id, `Created ${this.one(type)} draft`);
      if (this.collectedTypes.has(type)) {
        if (p.kind === "plugin") this.notify("form.received", { id, type });
      } else if (this.leavesForReview(p, type, origin)) {
        this.notify("review.waiting", { id, type });
        this.tellOfReview(id, type, clean);
      }
    });
    return this.view(p, this.load(id, "head"));
  }

  /**
   * A type with `rateLimit` takes only so many from one person in a while. What they removed still
   * counts, and whoever manages the site isn't counted.
   */
  private checkRate(p: Principal, type: string): void {
    const limit = this.typeDef(type).rateLimit;
    if (!limit || this.may(p, "write", "settings")) return;
    const since = new Date(Date.parse(this.now()) - limit.minutes * 60_000).toISOString();
    const recent = this.db.documents
      .find({ type, createdBy: originOf(p).createdBy, createdAt: { $gt: since } })
      .all()
      .map((d) => d.createdAt)
      .sort();
    if (recent.length < limit.most) return;
    const first = recent[recent.length - limit.most] ?? this.now();
    throw new ContentFlurryError("CF-DOC017", {
      most: limit.most,
      things:
        limit.most === 1 ? this.one(type) : wordsFor(type, this.types[type]).many.toLowerCase(),
      minutes: limit.minutes,
      wait: minutes(Date.parse(first) + limit.minutes * 60_000 - Date.parse(this.now())),
    });
  }

  /** Without a slug, it gets one from its title that nothing else has. */
  private withSlug(type: string, locale: string, data: Data, id?: string): Data {
    const { route, one, fields } = this.typeDef(type);
    const field = fields.slug;
    if (field?.kind !== "slug" || data.slug) return data;
    const title = String(data[field.from ?? this.titleOf(type)] ?? "").trim();
    if (!title) return data;
    // Letters that don't go in a slug, such as Japanese ones, leave nothing of the title.
    const wanted = slugify(title) || slugify(one ?? type) || "item";
    return { ...data, slug: freeSlug(this.db, { type, locale, route, id }, wanted) };
  }

  /** Its slug, when no other item of its type has it. */
  private slugFor(type: string, locale: string, data: Data, id?: string): string | null {
    const def = this.typeDef(type);
    const slug = slugOf(def, data);
    const other =
      slug && this.db.documents.find({ type, locale, slug, deletedAt: { $exists: false } }).first();
    if (other && other.id !== id)
      throw new ContentFlurryError("CF-DOC004", {
        path: def.route ? buildPath(def.route, data) : slug,
      });
    return slug;
  }

  /** Patch fields. Creates a draft of a published document if there isn't one. */
  updateDraft(
    p: Principal,
    id: string,
    patch: Data,
    options: {
      baseVersionId: string;
      message?: string;
      /**
       * An autosave while someone is writing. It updates their own autosaved draft version in
       * place when that version is under 30 minutes old and nothing is scheduled, so history gets
       * one version per writing session instead of one per pause.
       */
      autosave?: boolean;
      /**
       * It doesn't change what it says, such as a tidier title or a script's fix, so a theme's
       * “Updated” date stays. Only for who manages people, as with an import's dates.
       */
      keepEditedAt?: boolean;
    },
  ): Doc {
    const plain = this.plainTypeOf(id);
    if (plain) {
      if (options.keepEditedAt) this.noHistory(plain, "earlier dates");
      return this.plain.update(p, plain, id, patch);
    }
    const row = this.row(id);
    this.allow(p, {
      can: "write",
      table: row.type,
      to: `edit this ${this.one(row.type)}`,
      record: row,
    });
    const head = row.draftVersionId ?? row.publishedVersionId;
    if (head !== options.baseVersionId) {
      throw new ContentFlurryError("CF-DOC003", {
        type: row.type,
        base: options.baseVersionId,
        latest: String(head),
      });
    }
    // An old document can still be edited when its type has lost a field since; anything unknown in
    // the patch still fails. What was in that field stays if the site's owner took it out, because
    // it may be a mistake (D-135), or removed a field they had added (D-163). Otherwise it goes.
    const fields = this.types[row.type]?.fields ?? {};
    const saved = head ? this.versionData(head) : {};
    const current = this.known(row.type, saved);
    const removed = this.removedFields.get(row.type);
    const left = Object.entries(saved).filter(([k]) =>
      this.ownTypes.includes(row.type) || this.made.has(row.type)
        ? !Object.hasOwn(fields, k)
        : removed?.has(k),
    );
    const given = {
      ...this.validate(row.type, emptySlugOut({ ...current, ...patch }), "draft"),
      ...Object.fromEntries(left),
    };
    this.checkEdit(p, row, current, given, Object.keys(patch));
    this.checkHtml(p, current, given);
    const clean = this.withSlug(row.type, row.locale, given, id);
    const now = this.now();
    if (options.keepEditedAt) this.mayDate(p);
    const editedAt = options.keepEditedAt && head ? this.versionEditedAt(head) : null;
    const scheduled = this.db.schedules.find({ documentId: id }).any();
    this.tx(() => {
      // A scheduled version stays as it is, so what goes live is what was approved.
      const saved = this.history.of(row.type).save(id, clean, {
        base: head,
        by: p.id,
        message: options.message ?? null,
        ...(options.autosave ? { autosave: autosaveMessage } : {}),
        keep: scheduled,
      });
      if (saved.kind === "same") return;
      if (saved.kind === "live") {
        this.audit(
          p,
          "content.update",
          id,
          `Edited ${this.one(row.type)} back to the live version`,
        );
        return;
      }
      this.db.documents
        .find({ id })
        .set({ slug: this.slugFor(row.type, row.locale, clean, id), updatedAt: now });
      if (saved.kind === "merged") return;
      const versionId = saved.version;
      if (editedAt) this.db.versions.find({ id: versionId }).set({ editedAt });
      this.audit(p, "content.update", id, `Saved ${this.one(row.type)} draft`);
      // A scheduled publish follows edits by someone who could publish them anyway; anyone else's
      // edit (an agent's, by default) cancels it, so nothing goes live that wasn't approved.
      if (scheduled) {
        // Nor may it go live on an unconfirmed edit, when publishing asks for a passkey.
        const unconfirmed =
          this.confirmChanges && p.confirmed === false && this.isSensitive("publish", row.type);
        if (this.decisions.holds(p, "publish", row.type, row) && !unconfirmed) {
          this.db.schedules.find({ documentId: id }).set({ versionId });
        } else {
          this.db.schedules.find({ documentId: id }).remove();
          this.audit(
            p,
            "content.unschedule",
            id,
            `Scheduled publish cancelled: ${p.name} changed the draft`,
            "Scheduled publish cancelled: the draft was changed",
          );
        }
      }
      // Once when it starts waiting, not again for every save while it does.
      if (
        !this.collectedTypes.has(row.type) &&
        this.leavesForReview(p, row.type, row) &&
        !this.db.schedules.find({ documentId: id }).any() &&
        (scheduled || !row.draftVersionId || !this.wroteForReview(row.draftVersionId, row))
      ) {
        this.notify("review.waiting", { id, type: row.type });
        this.tellOfReview(id, row.type, clean);
      }
    });
    return this.view(p, this.load(id, "head"));
  }

  /**
   * A rule of the site can stop it, or only warn (D-155). A plugin can only warn (D-113). With `heed`,
   * a warning is thrown first, so a person can read it and decide. Otherwise it's published and noted.
   */
  publish(p: Principal, id: string, options: { heed?: boolean } = {}): Doc {
    this.notPlain(id, "publishing");
    const row = this.row(id);
    this.allow(p, {
      can: "publish",
      table: row.type,
      to: `publish this ${this.one(row.type)}`,
      record: row,
    });
    this.checkWaiting(p, row);
    const draft = row.draftVersionId;
    if (!draft) throw new ContentFlurryError("CF-DOC007", { action: "publish" });
    const def = this.typeDef(row.type);
    const data = this.validate(row.type, this.known(row.type, this.versionData(draft)), "full");
    const now = this.now();
    const dated =
      def.fields[dateField]?.kind === "datetime" && !data[dateField]
        ? this.firstLive(row, now)
        : null;
    if (dated) data[dateField] = dated;
    const path = def.route ? buildPath(def.route, data) : null;
    const said = this.publishing.ask(row, data, path);
    const verdicts = said.filter((s) => s.reasons.length);
    const title = oneLine(String(data[this.titleOf(row.type)] ?? ""), 80) || "Untitled";
    const unmet = this.rules.unmetIn(row.type, data);
    const warned = allSaid(unmet, verdicts);
    if (unmet.some((u) => u.level === "stop") || (warned && options.heed))
      throw new PublishStopped(id, title, unmet, verdicts);
    this.change(() => {
      if (dated)
        this.db.versions
          .find({ id: draft })
          .set({ data: { ...this.versionData(draft), [dateField]: dated } });
      for (const { plugin, failed } of said)
        if (failed)
          this.publishing.failed(
            plugin,
            `Its check of “${title}” didn't work, so that was published without it: ${failed}`,
          );
      if (path) {
        const taken = this.db.routes.find({ path, locale: row.locale }).first();
        if (taken && taken.documentId !== id) throw new ContentFlurryError("CF-DOC004", { path });
        const old = this.db.routes.find({ documentId: id }).first();
        this.db.routes.find({ documentId: id }).remove();
        this.db.routes.add({ path, locale: row.locale, documentId: id });
        // A path that becomes live again must not keep redirecting away.
        this.db.redirects.find({ fromPath: path, locale: row.locale }).remove();
        if (old && old.path !== path) {
          this.db.redirects.put({ fromPath: old.path, locale: row.locale, toPath: path });
          // Earlier redirects pointing at the old path now point at the new one, so there are no chains.
          this.db.redirects.find({ toPath: old.path, locale: row.locale }).set({ toPath: path });
        }
      }
      this.history.of(row.type).publish(id);
      this.audit(
        p,
        "content.publish",
        id,
        `Published ${this.one(row.type)}${path ? ` at ${path}` : ""}${warned ? `. ${warned}` : ""}`,
      );
      if (warned && p.id === scheduler.id) this.publishing.warnedOnSchedule(id, title, warned);
      this.notifyContent(
        row.publishedVersionId ? "content.updated" : "content.published",
        row,
        path,
      );
      if (!row.publishedVersionId) announce(this.db, row, data[dateField], now, this.zone());
    });
    this.emit(row.type, id);
    return this.view(p, this.load(id, "published"));
  }

  /** When something went live: now the first time, and after that the date it had, if it was cleared. */
  private firstLive(row: DocRow, now: string): string {
    if (!row.publishedVersionId) return now;
    const had = this.versionData(row.publishedVersionId)[dateField];
    return typeof had === "string" && had ? had : row.createdAt;
  }

  unpublish(p: Principal, id: string): Doc {
    this.notPlain(id, "publishing");
    const row = this.row(id);
    this.allow(p, {
      can: "publish",
      table: row.type,
      to: `unpublish this ${this.one(row.type)}`,
      record: row,
    });
    const path = this.livePath(id);
    this.change(() => {
      this.db.routes.find({ documentId: id }).remove();
      // What was live stays as the draft, so nothing is lost.
      this.history.of(row.type).unpublish(id);
      this.audit(p, "content.unpublish", id, `Unpublished ${this.one(row.type)}`);
      if (row.publishedVersionId) this.notifyContent("content.unpublished", row, path);
    });
    this.emit(row.type, id);
    return this.view(p, this.load(id, "head"));
  }

  discardDraft(p: Principal, id: string): Doc {
    const row = this.row(id);
    this.allow(p, {
      can: "write",
      table: row.type,
      to: `discard changes to this ${this.one(row.type)}`,
      record: row,
    });
    if (!row.draftVersionId || !row.publishedVersionId) {
      throw new ContentFlurryError("CF-DOC007", { action: "discard" });
    }
    this.checkEdit(
      p,
      row,
      this.versionData(row.draftVersionId),
      this.versionData(row.publishedVersionId),
    );
    this.change(() => {
      this.history.of(row.type).discard(id);
      this.db.schedules.find({ documentId: id }).remove();
      this.audit(p, "content.discard", id, `Discarded ${this.one(row.type)} changes`);
    });
    return this.view(p, this.load(id, "published"));
  }

  /** Make a change after which deleted text can't be read back out of the database file. */
  protected erase(run: () => void): void {
    this.db.exec("PRAGMA secure_delete = ON");
    try {
      this.change(run);
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.db.exec("PRAGMA secure_delete = OFF");
    }
  }

  /** Saying when something last changed, other than now, is for who manages people. */
  private mayDate(p: Principal): void {
    this.allow(p, "say when something was last changed");
  }

  protected insertRefs(documentId: string, versionId: string, data: Data): void {
    // Also for one in the trash.
    const type = this.db.documents.find({ id: documentId }).first()?.type ?? "";
    for (const [name, field] of Object.entries(this.typeDef(type).fields)) {
      if (field.kind !== "reference" && field.kind !== "media") continue;
      const value = data[name];
      for (const to of Array.isArray(value) ? value : value ? [value] : []) {
        this.db.refs.add({
          fromDocumentId: documentId,
          fromVersionId: versionId,
          fieldPath: name,
          toId: String(to),
        });
      }
    }
  }
}
