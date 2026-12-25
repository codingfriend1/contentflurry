import {
  asking,
  type Checks,
  fromRow,
  openTable,
  renames,
  toRow,
} from "@contentflurry/collections";
import {
  type Find,
  type Records,
  type Row as RowOfColumns,
  Tables,
  table,
  text,
  time,
} from "@contentflurry/query";
import { type ContentType, startingData } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import type { Operation } from "../access/role.ts";
import { slugify } from "../content/slugify.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { minutes, originOf, uuidv7 } from "./broker/helpers.ts";
import type { Data, Doc, FindOptions } from "./broker/types.ts";
import type { Database } from "./database.ts";
import { purgeDocuments } from "./erase.ts";

type Row = Record<string, unknown>;

/** What every item of a plain kind has besides its fields. A field can't be called one of these. */
const itemColumns = {
  id: text().key(),
  locale: text(),
  createdBy: text().about("authorship"),
  agentId: text().optional(),
  createdAt: time(),
  updatedAt: time(),
  /** When it went to the trash. It's deleted for good `trashDays` after. */
  deletedAt: time().optional(),
};
type ItemRow = RowOfColumns<typeof itemColumns>;
export const plainItemWords = Object.keys(itemColumns);

const always = table({ columns: itemColumns, index: ["createdAt", "createdBy"] });

/** What isn't in the trash. */
const notTrashed = { deletedAt: { $exists: false } } as const;

/** What `PlainKinds` needs from the broker: who may do what, and how a change is saved and told. */
export interface PlainHost {
  db: Database;
  defaultLocale: string;
  now(): string;
  /** The kinds kept in tables of their own: never published, so with no versions. */
  plainTypes(): readonly string[];
  /** Every kind the site knows. */
  knownTypes(): readonly string[];
  typeDef(type: string): ContentType;
  one(type: string): string;
  /** What several are called, in a sentence: “reviews”. */
  many(type: string): string;
  titleOf(type: string): string;
  /** How asking a kind's items is checked, by the same permissions as all content. */
  checks(type: string): Checks<Principal>;
  /** Whether `p` can see a field on every item of the kind they can open, so a list can go by it. */
  sees(p: Principal, type: string, field: string): boolean;
  /** Stops unless `p` may do this to an item, as it is with `data`. */
  permit(p: Principal, op: Operation, item: PlainItem, data: Data, to: string): void;
  /** Whether `p` may do this to an item, as it is with `data`. */
  mayDo(p: Principal, op: Operation, item: PlainItem, data: Data): boolean;
  /** Stops unless `p` may do this to some item of the kind. */
  mayAny(p: Principal, op: Operation, type: string, to: string): void;
  checkCreate(p: Principal, type: string, data: Data): void;
  checkEdit(
    p: Principal,
    item: PlainItem,
    before: Data,
    after: Data,
    sent: readonly string[],
  ): void;
  checkHtml(p: Principal, before: Data, after: Data): void;
  validate(type: string, data: Data, mode: "draft" | "full"): Data;
  /** Who isn't counted by a kind's `rateLimit`: whoever manages the site. */
  manages(p: Principal): boolean;
  change<T>(run: () => T): T;
  /** Say what's different now, so pages that read it are drawn again. */
  changed(tags: string[]): void;
  audit(p: Principal, action: string, target: string, summary: string): void;
  /** A plugin collected something, such as a message from its form. */
  received(p: Principal, type: string, id: string): void;
}

/** An item of a plain kind, as a permission looks at it. */
export interface PlainItem {
  type: string;
  id: string;
  createdBy: string;
  agentId: string | null;
}

/**
 * The kinds of content that are never published, such as the messages of a contact form, each kept in a
 * table of its own built from its fields (D-255). Asked like every collection: each item is checked by
 * the same permissions as content. An item has no versions and nobody publishes it. Removing one puts
 * it in the trash, as with all content.
 *
 *     broker.plain.create(p, "plugins.contact.message", { email: "ann@example.com", message: "Hi" });
 *     broker.plain.find(p, "plugins.contact.message", { query: { email: "ann@example.com" } });
 */
export class PlainKinds {
  private readonly host: PlainHost;
  private readonly tables: Tables;

  constructor(host: PlainHost) {
    this.host = host;
    this.tables = new Tables(host.db, "kind_");
  }

  /** Whether this is a kind kept in a table of its own. */
  has(type: string): boolean {
    return this.host.plainTypes().includes(type);
  }

  /** The kind of a plain item, or null when no plain kind has it. */
  typeOf(id: string): string | null {
    return this.host.plainTypes().find((type) => this.rows(type).get({ id }) !== null) ?? null;
  }

  create(p: Principal, type: string, data: Data, options: { locale?: string } = {}): Doc {
    const { host } = this;
    host.mayAny(p, "create", type, `create ${host.one(type)}`);
    this.checkRate(p, type);
    const def = host.typeDef(type);
    const locale = options.locale ?? host.defaultLocale;
    const id = uuidv7();
    const given = host.validate(type, withoutEmptySlug({ ...startingData(def), ...data }), "draft");
    const clean = host.validate(type, this.withSlug(type, locale, given, id), "full");
    host.checkCreate(p, type, clean);
    host.checkHtml(p, {}, clean);
    const now = host.now();
    const origin = originOf(p);
    const row: Row = {
      ...this.columnsOf(type, clean),
      id,
      locale,
      createdBy: origin.createdBy,
      agentId: origin.agentId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    host.change(() => {
      this.rows(type).create(row);
      host.audit(p, "content.create", `${type}/${id}`, `Created ${host.one(type)}`);
    });
    this.told(type, id);
    host.received(p, type, id);
    return this.asDoc(type, this.visible(p, type, row));
  }

  /** One item, which only someone who may see the kind's items can read: none of them is live. */
  get(p: Principal, type: string, id: string): Doc {
    const row = this.asked(p, type).get({ id, ...notTrashed });
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: type, id });
    return this.asDoc(type, row);
  }

  find(p: Principal, type: string, options: FindOptions = {}): Doc[] {
    const asked = this.question(p, type, options);
    if (!asked) return [];
    const limit = Math.min(
      Math.max(Math.trunc(options.limit ?? 50) || 1, 1),
      p.kind === "user" ? 1000 : 500,
    );
    const skip = Math.max(Math.trunc(options.skip ?? 0) || 0, 0);
    const rows = this.asked(p, type).find({ query: asked.query, sort: asked.sort, limit, skip });
    const picked = options.fields && new Set([...plainItemWords, "slug", ...options.fields]);
    return rows.map((row) =>
      this.asDoc(
        type,
        picked ? Object.fromEntries(Object.entries(row).filter(([k]) => picked.has(k))) : row,
      ),
    );
  }

  count(p: Principal, type: string, options: Omit<FindOptions, "limit" | "skip"> = {}): number {
    const asked = this.question(p, type, options);
    // Asked even when it can find nothing, so someone who may see none of them is refused.
    return this.asked(p, type).count(asked?.query ?? { id: { $in: [] } });
  }

  /** Change some fields. Each one changed is checked as the item is and as it would be. */
  update(p: Principal, type: string, id: string, patch: Data): Doc {
    const { host } = this;
    const row = this.rows(type).get({ id, ...notTrashed });
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: type, id });
    const item = itemOf(type, row);
    const before = this.fieldsIn(type, row);
    host.permit(p, "write", item, before, `change this ${host.one(type)}`);
    const merged = host.validate(type, withoutEmptySlug({ ...before, ...patch }), "draft");
    const after = host.validate(type, this.withSlug(type, item.locale, merged, id), "full");
    host.checkEdit(p, item, before, after, Object.keys(patch));
    host.checkHtml(p, before, after);
    const now = host.now();
    host.change(() => {
      this.rows(type).update({ id }, { ...this.columnsOf(type, after), updatedAt: now });
      host.audit(p, "content.update", `${type}/${id}`, `Changed ${host.one(type)}`);
    });
    this.told(type, id);
    return this.asDoc(type, this.visible(p, type, { ...row, ...after, updatedAt: now }));
  }

  /** An item and its fields as they're kept, for the broker to check something about it. Nobody's checked here. */
  kept(type: string, id: string): { item: PlainItem; data: Data } | null {
    const row = this.rows(type).get({ id });
    return row && { item: itemOf(type, row), data: this.fieldsIn(type, row) };
  }

  /** Every item of a kind, as it's kept, for export and erasing. Nobody's checked here. */
  every(type: string): ({ id: string; data: Data } & { createdAt: string; updatedAt: string })[] {
    return this.rows(type)
      .find({ sort: { createdAt: 1 } })
      .map((row) => ({
        id: String(row.id),
        createdAt: String(row.createdAt),
        updatedAt: String(row.updatedAt),
        data: this.fieldsIn(type, row),
      }));
  }

  /** Empty fields of an item, such as what's about someone who asked to be erased. Nobody's checked here. */
  scrub(type: string, id: string, fields: readonly string[]): void {
    const known = fields.filter((name) => name in this.host.typeDef(type).fields);
    if (!known.length) return;
    this.rows(type).update({ id }, Object.fromEntries(known.map((name) => [name, null])));
  }

  /** Put an item in the trash. It goes for good `trashDays` later, or when someone empties it. */
  trash(p: Principal, type: string, id: string): void {
    const { host } = this;
    const row = this.rows(type).get({ id, ...notTrashed });
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: type, id });
    host.permit(
      p,
      "delete",
      itemOf(type, row),
      this.fieldsIn(type, row),
      `move this ${host.one(type)} to the trash`,
    );
    host.change(() => {
      this.rows(type).update({ id }, { deletedAt: host.now() });
      host.audit(p, "content.trash", `${type}/${id}`, `Moved ${host.one(type)} to the trash`);
    });
    this.told(type, id);
  }

  /** What's in a kind's trash that `p` may take out or delete, with when each went in. */
  trashed(p: Principal, type: string): { id: string; data: Data; deletedAt: string }[] {
    return this.rows(type)
      .find({ query: { deletedAt: { $exists: true } } })
      .filter((row) => this.host.mayDo(p, "delete", itemOf(type, row), this.fieldsIn(type, row)))
      .map((row) => ({
        id: String(row.id),
        data: this.fieldsIn(type, row),
        deletedAt: String(row.deletedAt),
      }));
  }

  /** Take an item out of the trash. It keeps its address, which nothing else took while it was there. */
  untrash(p: Principal, type: string, id: string): { type: string; slug: string | null } {
    const { host } = this;
    const row = this.inTrash(type, id);
    host.permit(
      p,
      "delete",
      itemOf(type, row),
      this.fieldsIn(type, row),
      `bring back this ${host.one(type)}`,
    );
    host.change(() => {
      this.rows(type).update({ id }, { deletedAt: null, updatedAt: host.now() });
      host.audit(p, "content.untrash", `${type}/${id}`, `Took ${host.one(type)} out of the trash`);
    });
    this.told(type, id);
    return { type, slug: typeof row.slug === "string" ? row.slug : null };
  }

  /** Delete items in the trash for good. The broker has asked for a passkey first. */
  purge(p: Principal, type: string, ids: readonly string[]): void {
    const { host } = this;
    const rows = ids.map((id) => this.inTrash(type, id));
    for (const row of rows)
      host.permit(
        p,
        "delete",
        itemOf(type, row),
        this.fieldsIn(type, row),
        `delete this ${host.one(type)} forever`,
      );
    host.change(() => {
      for (const { id } of rows) {
        this.rows(type).remove({ id: String(id) });
        forgetItem(host.db, String(id));
        host.audit(
          p,
          "content.purge",
          `${type}/${id}`,
          `Deleted ${host.one(type)} from the trash forever`,
        );
      }
    });
  }

  /** Delete what went in the trash before `cutoff`, as the site does each day. Says how many went. */
  prune(cutoff: string): number {
    let n = 0;
    for (const type of this.host.plainTypes()) {
      const going = this.rows(type).find({ query: { deletedAt: { $lt: cutoff } } });
      for (const row of going) {
        this.rows(type).remove({ id: String(row.id) });
        forgetItem(this.host.db, String(row.id));
      }
      n += going.length;
    }
    return n;
  }

  /** A page that read the kind, such as one a plugin adds notes to from it, is drawn again. */
  private told(type: string, id: string): void {
    this.host.changed([`doc:${id}`, `type:${type}`]);
  }

  private inTrash(type: string, id: string): Row {
    const row = this.rows(type).get({ id, deletedAt: { $exists: true } });
    if (!row) throw new ContentFlurryError("CF-DOC010");
    return row;
  }

  /**
   * Keep each kind's items where its kind is kept now: one that's never published in its own table,
   * and any other as documents, with versions. An item that moves to a table keeps what it says now,
   * without its earlier versions, and stays in the trash if it was there (D-255). Each move is all or
   * nothing.
   */
  settle(): void {
    const { db } = this.host;
    for (const type of this.host.plainTypes()) {
      // A kind whose fields can't be columns is told when the site starts, not when it's first used.
      openTable(type, this.host.typeDef(type).fields, always);
      const docs = db.documents.find({ type }).all();
      if (!docs.length) continue;
      this.within(() => {
        const rows = this.rows(type);
        for (const doc of docs) {
          const version = doc.draftVersionId ?? doc.publishedVersionId;
          if (!version) continue;
          const data = db.versions.find({ id: version }).first()?.data ?? {};
          rows.create({
            ...this.columnsOf(type, data),
            id: doc.id,
            locale: doc.locale,
            createdBy: doc.createdBy,
            agentId: doc.agentId ?? null,
            createdAt: doc.createdAt,
            updatedAt: doc.updatedAt,
            deletedAt: doc.deletedAt ?? null,
          });
        }
        purgeDocuments(
          db,
          docs.map((d) => d.id),
        );
      });
    }
    // A kind that's published now, such as one the owner let a plugin give pages, has its items back.
    const known = this.host.knownTypes();
    for (const type of this.tables.find()) {
      if (!known.includes(type) || this.has(type)) continue;
      this.within(() => {
        for (const row of this.rows(type).find()) {
          const versionId = uuidv7();
          const { id, slug } = row;
          const at = String(row.updatedAt);
          const { createdBy, agentId, locale, createdAt, deletedAt } = row as unknown as ItemRow;
          db.documents.add({
            id: String(id),
            type,
            locale,
            status: "draft",
            slug: typeof slug === "string" ? slug : null,
            draftVersionId: versionId,
            createdBy,
            agentId,
            createdAt,
            updatedAt: at,
            deletedAt,
          });
          db.versions.add({
            id: versionId,
            documentId: String(id),
            data: this.fieldsIn(type, row),
            createdBy,
            createdAt: at,
          });
        }
        this.tables.drop(type);
      });
    }
  }

  /** Do it all, or nothing, inside a change that's already being made or on its own. */
  private within(run: () => void): void {
    const { db } = this.host;
    db.exec("SAVEPOINT plain_kinds");
    try {
      run();
      db.exec("RELEASE plain_kinds");
    } catch (err) {
      db.exec("ROLLBACK TO plain_kinds; RELEASE plain_kinds");
      throw err;
    }
  }

  /** Whether anything of a kind is kept in its table, even when nothing on the site knows the kind now. */
  holdsAny(type: string): boolean {
    return this.tables.holdsAny(type);
  }

  /** Give what's kept of one kind to another name, when its plugin calls it something else now. */
  move(from: string, to: string): void {
    if (this.tables.has(from)) this.tables.move(from, to);
  }

  /** The rows of a kind's table, made or brought up to its fields first. Nobody's checked here. */
  rows(type: string): Records<Row> {
    const { fields } = this.host.typeDef(type);
    return this.tables.records(type, openTable(type, fields, always), renames(fields));
  }

  /** A kind's items as `p` may read them. */
  private asked(p: Principal, type: string): Records<Row> {
    return asking(this.host.checks(type), p, type, { always: plainItemWords }, this.rows(type));
  }

  /**
   * What's asked of a kind, as a question for its table, or null when it can find nothing: a query on a
   * field they can't see finds nothing, and a sort by one is left out.
   */
  private question(
    p: Principal,
    type: string,
    options: Omit<FindOptions, "limit" | "skip">,
  ): { query: Find<Row>; sort: Record<string, 1 | -1> } | null {
    const def = this.host.typeDef(type);
    const { query = {}, sort = {}, locale = this.host.defaultLocale } = options;
    const sees = (name: string) => plainItemWords.includes(name) || this.host.sees(p, type, name);
    if (options.state && options.state !== "draft") return null;
    const asked: Row = { locale, ...notTrashed };
    for (const [name, value] of Object.entries(query)) {
      // Never live, so every one is a draft.
      if (name === "status") {
        if (value !== "draft") return null;
        continue;
      }
      if (name !== "id" && !def.fields[name])
        throw new ContentFlurryError("CF-QRY001", { field: name, type });
      if (!sees(name)) return null;
      const field = def.fields[name];
      // One of several: a plain value is one the list holds.
      asked[name] =
        field && "many" in field && field.many && (value === null || typeof value !== "object")
          ? { $has: value }
          : value;
    }
    if (options.author) asked.createdBy = options.author;
    if (options.search) asked[this.host.titleOf(type)] = { $contains: options.search };
    if (options.after !== undefined) {
      // Ids are in the order they were made, so nothing is skipped or repeated between two steps.
      if (options.after) asked.id = { $lt: options.after };
      return { query: asked as Find<Row>, sort: { id: -1 } };
    }
    const [[by, way] = []] = Object.entries(sort);
    const order = by && way && sees(by) && (plainItemWords.includes(by) || def.fields[by]);
    return { query: asked as Find<Row>, sort: order ? { [by]: way } : { createdAt: -1 } };
  }

  /** What `p` may read of a row: checked as they'd find it. */
  private visible(p: Principal, type: string, row: Row): Row {
    const open = this.host
      .checks(type)
      .fields(p, "see", type, { by: [], data: row, published: false });
    if (open === "all") return row;
    return Object.fromEntries(
      Object.entries(row).filter(([k]) => plainItemWords.includes(k) || open.includes(k)),
    );
  }

  /**
   * A kind with `rateLimit` takes only so many from one person in a while. What they removed still
   * counts, so it's counted in the activity log. Whoever manages the site isn't counted.
   */
  private checkRate(p: Principal, type: string): void {
    const limit = this.host.typeDef(type).rateLimit;
    if (!limit || this.host.manages(p)) return;
    const since = new Date(Date.parse(this.host.now()) - limit.minutes * 60_000).toISOString();
    const recent = this.host.db.auditLog
      .find({
        principalId: p.id,
        action: "content.create",
        target: { $startsWith: `${type}/` },
        at: { $gt: since },
      })
      .all()
      .map((entry) => entry.at)
      .sort();
    if (recent.length < limit.most) return;
    const first = recent[recent.length - limit.most] ?? this.host.now();
    const wait = Date.parse(first) + limit.minutes * 60_000 - Date.parse(this.host.now());
    throw new ContentFlurryError("CF-DOC017", {
      most: limit.most,
      things: limit.most === 1 ? this.host.one(type) : this.host.many(type),
      minutes: limit.minutes,
      wait: minutes(wait),
    });
  }

  /** Without a slug, an item of a kind with one gets one from its title that no other item has. */
  private withSlug(type: string, locale: string, data: Data, id: string): Data {
    const field = this.host.typeDef(type).fields.slug;
    if (field?.kind !== "slug") return data;
    const rows = this.rows(type);
    const taken = (slug: string) => {
      const other = rows.get({ slug, locale });
      return other !== null && other.id !== id;
    };
    if (typeof data.slug === "string" && data.slug) {
      if (taken(data.slug)) throw new ContentFlurryError("CF-DOC004", { path: data.slug });
      return data;
    }
    const title = String(data[field.from ?? this.host.titleOf(type)] ?? "").trim();
    if (!title) return data;
    const wanted = slugify(title) || "item";
    let slug = wanted;
    for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
    return { ...data, slug };
  }

  /** A column for each field it has, empty for the ones it doesn't. */
  private columnsOf(type: string, data: Data): Row {
    return toRow(this.host.typeDef(type).fields, data);
  }

  /** The fields a row holds, without what every item has. */
  private fieldsIn(type: string, row: Row): Data {
    return fromRow(this.host.typeDef(type).fields, row);
  }

  /** An item in the shape every content item has, so lists and the editor read it the same way. */
  private asDoc(type: string, row: Row): Doc {
    const id = String(row.id);
    const updatedAt = String(row.updatedAt ?? "");
    return {
      id,
      type,
      locale: String(row.locale ?? this.host.defaultLocale),
      status: "draft",
      audience: "everyone",
      group: null,
      slug: typeof row.slug === "string" ? row.slug : null,
      versionId: id,
      data: this.fieldsIn(type, row),
      publishedVersionId: null,
      draftVersionId: id,
      createdBy: String(row.createdBy ?? ""),
      createdAt: String(row.createdAt ?? ""),
      updatedAt,
      editedAt: updatedAt,
    };
  }
}

/** An empty slug is none, so the item gets one from its title. */
const withoutEmptySlug = ({ slug, ...rest }: Data): Data => (slug ? { ...rest, slug } : rest);

const itemOf = (type: string, row: Row): PlainItem & { locale: string } => ({
  type,
  id: String(row.id),
  createdBy: String(row.createdBy ?? ""),
  agentId: typeof row.agentId === "string" ? row.agentId : null,
  locale: String(row.locale ?? ""),
});

/** What waits to go somewhere about an item that's gone, such as to a webhook. */
export function forgetItem(db: Database, id: string): void {
  for (const sql of [
    "DELETE FROM webhook_deliveries WHERE json_extract(data, '$.id') = ?",
    "DELETE FROM plugin_jobs WHERE json_extract(data, '$.id') = ?",
    "DELETE FROM erase_requests WHERE document_id = ?",
  ])
    db.prepare(sql).run(id);
}
