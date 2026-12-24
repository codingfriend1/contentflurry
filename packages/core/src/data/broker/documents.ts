import { type DraftStore, Drafts } from "@contentflurry/collections";
import { type ContentType, startingData } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { slugify } from "../../content/slugify.ts";
import { wordsFor } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { purgeDocuments } from "../erase.ts";
import { isGroupName } from "../groups.ts";
import { oneLine } from "../mail.ts";
import { buildPath, freeSlug } from "../paths.ts";
import { allSaid, PublishStopped } from "../plugin-jobs.ts";
import { Publishing } from "../rules/publishing.ts";
import { Rules } from "../rules/rules.ts";
import { Scheduling } from "../scheduling.ts";
import { announce } from "../subscribers.ts";
import { dateField, minutes, originOf, sameData, scheduler, siteOrder, uuidv7 } from "./helpers.ts";
import { Search } from "./search.ts";
import type { Audience, Data, Doc, DocRow, VersionInfo } from "./types.ts";

/** The message on versions the admin saves on its own while someone writes. */
export const autosaveMessage = "Autosaved";

function slugOf(def: ContentType, data: Data): string | null {
  return def.fields.slug && typeof data.slug === "string" ? data.slug : null;
}

/** An empty slug is none, so the item gets one from its title. */
const emptySlugOut = ({ slug, ...rest }: Data): Data => (slug ? { ...rest, slug } : rest);

/** Writing content: drafts, versions, publishing now or later, who can open it, and the trash. */
/** The most items one list can be put in order with. */
const mostInOrder = 10_000;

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

  private forPublishing() {
    return {
      holds: (p: Principal, op: Operation, table: string, record?: DocRow) =>
        this.holds(p, op, table, record),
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
    holds: (p, op, on, doc) => this.holds(p, op, on, doc),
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
    const can = this.makes(type);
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
      const versionId = this.drafts(type).start(id, clean, p.id, options.message ?? null);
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
      const saved = this.drafts(row.type).save(id, clean, {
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
        if (this.holds(p, "publish", row.type, row) && !unconfirmed) {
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
      this.drafts(row.type).publish(id);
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

  /**
   * Choose who can open a page: everyone, only members or only the team. It counts at once, and isn't part of a
   * version, so neither an old version nor a waiting draft can change it. Only people decide this:
   * an agent, a key or a plugin could otherwise put a private page in front of everyone.
   */
  setAudience(p: Principal, id: string, audience: Audience, group: string | null = null): Doc {
    if (group !== null && audience !== "members")
      throw new ContentFlurryError("CF-MEM009", {
        reason: "only a page for members can be kept for a group",
      });
    if (group !== null && !isGroupName(group))
      throw new ContentFlurryError("CF-MEM009", {
        reason: "a group is named like supporters or donations:supporters",
      });
    const row = this.row(id);
    const live = row.publishedVersionId !== null;
    this.allow(p, {
      can: live ? "publish" : "write",
      table: row.type,
      to: `choose who can open this ${this.one(row.type)}`,
      record: row,
    });
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-MEM009", {
        reason: "only people can choose who can open a page",
      });
    if (!this.typeDef(row.type).route)
      throw new ContentFlurryError("CF-MEM009", {
        reason: `a ${this.one(row.type)} has no page of its own to open`,
      });
    if (row.audience === audience && (row.forGroup ?? null) === group)
      return this.view(p, this.load(id, "head"));
    const path = this.livePath(id);
    const changed = { ...row, audience, forGroup: group };
    this.change(() => {
      // Told before and after, so for outside tools it leaves the site or appears on it.
      if (live) this.notifyContent("content.unpublished", row, path);
      this.db.documents.find({ id }).set({ audience, forGroup: group, updatedAt: this.now() });
      this.audit(
        p,
        "content.audience",
        id,
        `Let ${audience === "everyone" ? audience : `only ${audience === "team" ? "the team" : group ? `members in the group ${group}` : audience}`} open this ${this.one(row.type)}`,
      );
      if (live) this.notifyContent("content.published", changed, path);
      // Pages open to everyone aren't found by the name of one that isn't.
      this.search.renameLinked(id);
    });
    if (live) this.emit(row.type, id);
    return this.view(p, this.load(id, "head"));
  }

  /** The order someone put all of a type in by hand, as `sort: { order: 1 }` follows. Only ids `p` may see. */
  order(p: Principal, type: string): string[] {
    this.typeDef(type);
    const ids = this.placed(type);
    // Only what they may see: what's live, or drafts too for someone who works on them.
    const drafts = this.may(p, "see", type);
    const seen = new Set<string>();
    for (let n = 0; n < ids.length; n += 500) {
      const part = ids.slice(n, n + 500);
      const found = this.find(p, type, {
        query: { id: { $in: part } },
        drafts,
        fields: [],
        limit: 500,
      });
      for (const doc of found) seen.add(doc.id);
    }
    return ids.filter((id) => seen.has(id));
  }

  /**
   * Put all of a type in this order, which themes follow with `sort: { order: 1 }`. It's live at once.
   * What isn't in `ids` comes after, as if it had no place, and an empty list goes by date again. It's
   * for whoever may change the `order` field of any of that type (D-197).
   */
  reorder(p: Principal, type: string, ids: readonly string[]): void {
    this.typeDef(type);
    const to = `put all ${this.plural(type)} in order`;
    this.allow(p, { can: "write", table: type, to });
    if (!this.mayReorder(p, type))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: to,
        permission: `write the order of any ${this.one(type)}`,
      });
    const wrong = (reason: string) => new ContentFlurryError("CF-DOC018", { reason });
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
      throw wrong("give a list of ids");
    if (new Set(ids).size !== ids.length) throw wrong("an id is in the list twice");
    if (ids.length > mostInOrder) throw wrong(`a list can have at most ${mostInOrder}`);
    const known = new Set(
      this.db.documents
        .find({ id: { $in: [...ids] }, type })
        .only("id")
        .all()
        .map((d) => d.id),
    );
    const other = ids.find((id) => !known.has(id));
    if (other) throw wrong(`${other} isn't one of the ${this.plural(type)}`);
    // What was placed that they can't see, or that's in the trash, keeps its place, unless they go by date.
    const before = this.placed(type);
    const seen = new Set(ids.length ? this.order(p, type) : []);
    const placed = [...ids];
    if (ids.length)
      for (const [at, item] of before.entries())
        if (!seen.has(item) && !placed.includes(item))
          placed.splice(Math.min(at, placed.length), 0, item);
    this.change(() => {
      this.db.documents.find({ type, place: { $exists: true } }).set({ place: null });
      for (const [place, id] of placed.entries())
        this.db.documents.find({ id, type }).set({ place });
      this.audit(p, "content.order", type, `Put the ${this.plural(type)} in order`);
    });
    this.emitTags([`type:${type}`]);
  }

  /** Whether `p` may change the `order` field of any item of a type, which is what putting them in order is. */
  mayReorder(p: Principal, type: string): boolean {
    if (p.kind === "system") return true;
    return (
      this.may(p, "write", type) &&
      this.permissionsAbout(p, "write", type).some(
        (s) =>
          s.whose === "any" &&
          s.if === true &&
          (s.fields?.includes("all") || s.fields?.includes(siteOrder)),
      )
    );
  }

  /** The ids of a type that have a place, in order, whoever may see them. */
  private placed(type: string): string[] {
    return this.db.documents
      .find({ type, place: { $exists: true } })
      .oldest("place")
      .only("id")
      .all()
      .map((d) => d.id);
  }

  /**
   * Make an item someone else's, such as after they leave. Visitors see the new name at once, and
   * what a role opens as “own” follows. Only for who manages people, since it gives and takes access.
   */
  setAuthor(p: Principal, id: string, personId: string): Doc {
    const row = this.row(id);
    this.allow(p, {
      can: "write",
      table: row.type,
      to: `change this ${this.one(row.type)}`,
      record: row,
    });
    this.allow(p, "change who made something");
    const person = this.worker(personId);
    if (row.createdBy !== person.id) {
      this.change(() => {
        this.db.documents.find({ id }).set({ createdBy: person.id, updatedAt: this.now() });
        // It's theirs now, so it isn't also shared with them.
        this.db.shares.find({ documentId: id, principalId: person.id }).remove();
        this.audit(p, "content.author", id, `Changed who a ${this.one(row.type)} is by`);
      });
      if (row.publishedVersionId) this.emit(row.type, id);
    }
    return this.view(p, this.load(id, "head"));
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
      this.drafts(row.type).unpublish(id);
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
      this.drafts(row.type).discard(id);
      this.db.schedules.find({ documentId: id }).remove();
      this.audit(p, "content.discard", id, `Discarded ${this.one(row.type)} changes`);
    });
    return this.view(p, this.load(id, "published"));
  }

  history(p: Principal, id: string): VersionInfo[] {
    this.notPlain(id, "history");
    const row = this.row(id);
    this.allow(p, {
      can: "see",
      table: row.type,
      to: `see the history of this ${this.one(row.type)}`,
      record: row,
    });
    return this.drafts(row.type)
      .history(id)
      .map((v) => ({
        id: v.id,
        createdBy: v.by,
        createdAt: v.at,
        message: v.message,
        published: v.live,
        current: v.current,
      }));
  }

  /** Go back to an earlier version: it becomes the new draft. Publish to make it live. */
  revert(p: Principal, id: string, versionId: string): Doc {
    this.notPlain(id, "versions");
    const row = this.row(id);
    this.allow(p, {
      can: "write",
      table: row.type,
      to: `restore this ${this.one(row.type)}`,
      record: row,
    });
    const head = row.draftVersionId ?? row.publishedVersionId;
    const then = this.versionData(versionId, id);
    // Only what differs counts, or a field they can't change would always stop them.
    const changed = this.changed(row.type, head ? this.versionData(head) : {}, then);
    const data = Object.fromEntries(changed.map((field) => [field, then[field]]));
    return this.updateDraft(p, id, data, {
      baseVersionId: head as string,
      message: `Restored version from ${this.versionCreatedAt(versionId)}`,
    });
  }

  /** Move an item to the trash. One of a kind that's never published has none, and goes for good. */
  trash(p: Principal, id: string): void {
    const plain = this.plainTypeOf(id);
    if (plain) {
      this.plain.trash(p, plain, id);
      return;
    }
    const row = this.row(id);
    this.allow(p, {
      can: "delete",
      table: row.type,
      to: `move this ${this.one(row.type)} to the trash`,
      record: row,
    });
    const users = this.whereUsed(id);
    if (users.length) throw new ContentFlurryError("CF-DOC006", { count: users.length });
    const path = this.livePath(id);
    this.change(() => {
      this.db.routes.find({ documentId: id }).remove();
      this.db.schedules.find({ documentId: id }).remove();
      this.db.documents.find({ id }).set({ deletedAt: this.now() });
      this.audit(p, "content.trash", id, `Moved ${this.one(row.type)} to the trash`);
      this.notifyContent("content.trashed", row, path);
    });
    if (row.publishedVersionId) this.emit(row.type, id);
  }

  /**
   * Take something out of the trash. It comes back as a draft, even if it was live: putting a page
   * in front of visitors is always its own step. If its address was taken meanwhile, it gets the next free one.
   */
  untrash(p: Principal, id: string): { type: string; slug: string | null; moved: boolean } {
    const plain = this.plainTypeOf(id);
    if (plain) return { ...this.plain.untrash(p, plain, id), moved: false };
    const row = this.trashedRow(p, id, "bring back");
    const def = this.typeDef(row.type);
    if (
      def.single === true &&
      this.db.documents
        .find({ type: row.type, locale: row.locale, deletedAt: { $exists: false } })
        .any()
    )
      throw new ContentFlurryError("CF-DOC011", { type: row.type });
    const head = (row.draftVersionId ?? row.publishedVersionId) as string;
    const { type, locale } = row;
    const slug = row.slug && freeSlug(this.db, { type, locale, route: def.route, id }, row.slug);
    const moved = slug !== row.slug;
    const now = this.now();
    this.change(() => {
      const versionId = moved ? uuidv7() : head;
      this.db.documents.find({ id }).set({
        deletedAt: null,
        slug,
        draftVersionId: versionId,
        publishedVersionId: null,
        status: "draft",
        updatedAt: now,
      });
      if (moved)
        this.insertVersion(
          versionId,
          id,
          { ...this.versionData(head), slug },
          p,
          now,
          "Brought back with a new address",
          head,
          { editedAt: this.versionEditedAt(head) },
        );
      this.audit(p, "content.untrash", id, `Took ${this.one(row.type)} out of the trash`);
    });
    return { type: row.type, slug, moved };
  }

  /**
   * Delete something in the trash for good: every version of it. Only people can, and it asks for a
   * passkey, because it can't be taken back.
   */
  purge(p: Principal, ids: readonly string[]): void {
    const plain = new Map<string, string[]>();
    const docs: string[] = [];
    for (const id of ids) {
      const type = this.plainTypeOf(id);
      if (type) plain.set(type, [...(plain.get(type) ?? []), id]);
      else docs.push(id);
    }
    const rows = docs.map((id) => this.trashedRow(p, id, "delete forever"));
    if (!ids.length) return;
    this.able(p, "trash.purge", { count: ids.length });
    for (const [type, some] of plain) this.plain.purge(p, type, some);
    if (rows.length) this.purgeRows(p, rows);
  }

  protected purgeRows(p: Principal, rows: readonly DocRow[]): void {
    this.erase(() => {
      purgeDocuments(
        this.db,
        rows.map((row) => row.id),
      );
      for (const row of rows)
        this.audit(
          p,
          "content.purge",
          row.id,
          `Deleted ${this.one(row.type)} from the trash forever`,
        );
    });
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
  /**
   * An item's drafts and versions, kept in documents and versions (D-253). Saving the same is the
   * same as the type's fields compare it. Who may do it is checked before.
   */
  protected drafts(type: string): Drafts<Data> {
    const { db } = this;
    const fields = this.types[type]?.fields ?? {};
    const store: DraftStore<Data> = {
      pointers: (id) => {
        const row = db.documents.find({ id }).first();
        return row && { live: row.publishedVersionId, draft: row.draftVersionId };
      },
      point: (id, to) => {
        const was = db.documents.find({ id }).first();
        const status = to.live
          ? to.draft
            ? "published_with_changes"
            : "published"
          : was?.publishedVersionId
            ? "archived"
            : "draft";
        db.documents.find({ id }).set({
          publishedVersionId: to.live,
          draftVersionId: to.draft,
          status,
          updatedAt: this.now(),
        });
      },
      version: (id) => {
        const v = db.versions.find({ id }).first();
        return (
          v && { id: v.id, data: v.data, by: v.createdBy, at: v.createdAt, message: v.message }
        );
      },
      versions: (record) =>
        db
          .ask<{ id: string; createdBy: string; createdAt: string; message: string | null }>(
            "SELECT id, created_by, created_at, message FROM versions WHERE document_id = ? ORDER BY rowid DESC",
            record,
          )
          .map((v) => ({ id: v.id, by: v.createdBy, at: v.createdAt, message: v.message })),
      add: (record, v) => {
        db.versions.add({
          id: v.id,
          documentId: record,
          data: v.data,
          createdBy: v.by,
          createdAt: v.at,
          message: v.message,
          parentVersionId: v.parent,
        });
        this.insertRefs(record, v.id, v.data);
        this.pruneVersions(record);
      },
      rewrite: (id, data) => {
        const record = db.versions.find({ id }).first()?.documentId ?? "";
        db.versions.find({ id }).set({ data });
        db.refs.find({ fromVersionId: id }).remove();
        this.insertRefs(record, id, data);
      },
    };
    return new Drafts(store, {
      now: () => this.now(),
      newId: uuidv7,
      same: (a, b) => sameData(a, b, fields),
    });
  }

  private mayDate(p: Principal): void {
    this.allow(p, "say when something was last changed");
  }

  private insertVersion(
    versionId: string,
    documentId: string,
    data: Data,
    p: Principal,
    now: string,
    message: string | null,
    parent: string | null,
    { editedAt = null }: { editedAt?: string | null } = {},
  ): void {
    this.db.versions.add({
      id: versionId,
      documentId,
      data,
      createdBy: p.id,
      createdAt: now,
      message,
      parentVersionId: parent,
      editedAt,
    });
    this.insertRefs(documentId, versionId, data);
    this.pruneVersions(documentId);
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

  /**
   * Keep a document's newest `keepVersions` versions. The live version, the draft and a scheduled
   * version are always kept, whatever their age, so pruning never changes what's on the site.
   */
  private pruneVersions(documentId: string): void {
    const old = this.db.ask<{ id: string }>(
      `SELECT v.id FROM versions v JOIN documents d ON d.id = v.document_id
         WHERE v.document_id = ?
           AND v.id IS NOT d.published_version_id AND v.id IS NOT d.draft_version_id
           AND v.id NOT IN (SELECT version_id FROM schedules WHERE document_id = ?)
           AND v.rowid NOT IN (SELECT rowid FROM versions WHERE document_id = ? ORDER BY rowid DESC LIMIT ?)`,
      documentId,
      documentId,
      documentId,
      this.keepVersions,
    );
    const ids = old.map((v) => v.id);
    this.db.refs.find({ fromVersionId: { $in: ids } }).remove();
    this.db.versions.find({ id: { $in: ids } }).remove();
  }

  /** Apply the version limit to every document, e.g. after it's lowered or on the upgrade that adds it. */
  pruneAllVersions(): number {
    const before = this.db.versions.count();
    const ids = this.db.documents.all();
    this.tx(() => {
      for (const { id } of ids) this.pruneVersions(id);
    });
    return before - this.db.versions.count();
  }
}
