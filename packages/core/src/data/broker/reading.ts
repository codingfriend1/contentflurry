import { type Comparison, type Find as FindIn, fieldTest } from "@contentflurry/query";
import { isTest } from "@contentflurry/query/compare";
import { type ContentType, linksTo } from "@contentflurry/schema";
import type { Query } from "@contentflurry/schema/content";
import type { Principal } from "../../access/principal.ts";
import { builtInTypes } from "../../content/built-in-types.ts";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError, isContentFlurryError } from "../../errors/content-flurry-error.ts";
import { didYouMean } from "../../errors/did-you-mean.ts";
import { testsOf } from "../../query/asked.ts";
import { keyIdPrefix } from "../api-keys.ts";
import type { Images } from "../images/images.ts";
import { orderSql } from "../insights.ts";
import { dateField, originOf, siteOrder, trashDays } from "./helpers.ts";
import { People } from "./people.ts";
import type {
  Data,
  Doc,
  DocRow,
  FieldAccess,
  FindOptions,
  PathMatch,
  State,
  TrashedItem,
  VersionInfo,
} from "./types.ts";

/** What each state means for a query with `d`. */
type Find = FindIn<Record<string, unknown>>;
/** What finds nothing, for a question that can't find anything but still has to be asked. */
const nothing = { id: { $in: [] } };

const states: Record<State, string> = {
  draft: "d.published_version_id IS NULL AND d.id NOT IN (SELECT document_id FROM schedules)",
  scheduled: "d.id IN (SELECT document_id FROM schedules)",
  live: "d.published_version_id IS NOT NULL AND d.draft_version_id IS NULL",
  changes: "d.published_version_id IS NOT NULL AND d.draft_version_id IS NOT NULL",
  unpublished: "d.status = 'archived'",
};

/** Reading content: one item, lists, what waits for review, and what lives at an address. */
export abstract class Reading extends People {
  /** For advice on the pictures in an item. */
  abstract readonly images: Images;

  /** The title of a live page, or of its draft when it isn't live. */
  protected liveTitle(id: string): string {
    const row = this.db.ask<{ type: string; data: string }>(
      "SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = COALESCE(d.published_version_id, d.draft_version_id) WHERE d.id = ?",
      id,
    )[0];
    const title = row && (JSON.parse(row.data) as Data)[this.titleOf(row.type) ?? "title"];
    return typeof title === "string" && title ? title : "A page without a title";
  }

  /** What's in the trash that `p` could have put there, last deleted first. */
  trashed(p: Principal): TrashedItem[] {
    return Object.keys(this.types)
      .flatMap((type) => {
        const scope = this.draftScope(p, type);
        if (!scope) return [];
        const rows = this.db.ask<
          DocRow & {
            deletedAt: string;
            data: string;
          }
        >(
          `SELECT d.*, v.data FROM documents d JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
             WHERE d.type = ? AND d.deleted_at IS NOT NULL AND ${scope.sql}`,
          type,
          ...scope.params,
        );
        return rows
          .filter((row) => this.holds(p, "delete", type, row))
          .map((row) => {
            const data = JSON.parse(row.data) as Data;
            return {
              id: row.id,
              type,
              title: textOf(data[this.titleOf(type)] ?? data.name),
              wasLive: row.publishedVersionId !== null,
              deletedAt: row.deletedAt,
              goesAt: new Date(Date.parse(row.deletedAt) + trashDays * 86_400_000).toISOString(),
            };
          });
      })
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || b.id.localeCompare(a.id));
  }

  protected trashedRow(p: Principal, id: string, action: string): DocRow {
    const row = this.db.documents
      .find({ id, type: { $ne: "comments" }, deletedAt: { $exists: true } })
      .first();
    if (!row) throw new ContentFlurryError("CF-DOC010");
    this.allow(p, {
      can: "delete",
      table: row.type,
      to: `${action} this ${this.one(row.type)}`,
      record: row,
    });
    return row;
  }

  /**
   * Whether a preview link made by someone still works: they can open the draft now, and see every
   * field a preview shows. A link carries its maker's access, so it ends when theirs does.
   */
  mayPreview(by: string, id: string): boolean {
    const [makerId = "", forId] = by.split("+");
    const maker = this.db.principals.find({ id: makerId, removedAt: { $exists: false } }).first();
    const item = this.db.documents.find({ id, deletedAt: { $exists: false } }).any();
    if (!maker || !item) return false;
    const p = this.principal({
      id: makerId,
      kind: maker.kind,
      name: "",
      ...(forId ? { for: { id: forId } } : {}),
    });
    return this.may(p, "see", { id }) && this.showsPage(p, id);
  }

  /** Whether `p` can see everything a page shows. Nothing sensitive is ever on one. */
  showsPage(p: Principal, id: string): boolean {
    return this.opensAPage(this.fieldAccess(p, { id }).read, this.row(id).type);
  }

  /** Who a preview link is made by. One an agent makes for someone stops working when either loses access. */
  previewMaker(p: Principal): string {
    return p.for ? `${p.id}+${p.for.id}` : p.id;
  }

  /** Whether the owner has a plugin turned on, for telling whoever writes. Says nothing else about it. */
  pluginIsOn(name: string): boolean {
    return this.db.plugins.find({ name, status: "active" }).any();
  }

  get(p: Principal, id: string, options: { drafts?: boolean } = {}): Doc {
    const row = this.row(id);
    if (options.drafts) {
      this.allow(p, {
        can: "see",
        table: row.type,
        to: `see drafts of this ${this.one(row.type)}`,
        record: row,
      });
      return this.view(p, this.load(id, "head"));
    }
    // Someone who may see some of them is told the same about the others as about one that isn't there.
    if (!this.may(p, "read", row.type))
      this.allow(p, {
        can: "read",
        table: row.type,
        to: `read ${this.one(row.type)}`,
        record: row,
      });
    // The same answer for one that isn't live and one that only members can open.
    if (!row.publishedVersionId || !this.opens(p, row) || !this.holds(p, "read", row.type, row))
      throw new ContentFlurryError("CF-DOC001", { what: row.type, id });
    return this.view(p, this.load(id, "published"));
  }

  history(p: Principal, id: string): VersionInfo[] {
    const row = this.row(id);
    this.allow(p, {
      can: "see",
      table: row.type,
      to: `see the history of this ${this.one(row.type)}`,
      record: row,
    });
    const head = row.draftVersionId ?? row.publishedVersionId;
    const rows = this.db.ask<{
      id: string;
      createdBy: string;
      createdAt: string;
      message: string | null;
    }>(
      "SELECT id, created_by, created_at, message FROM versions WHERE document_id = ? ORDER BY rowid DESC",
      id,
    );
    return rows.map((v) => ({
      id: v.id,
      createdBy: v.createdBy,
      createdAt: v.createdAt,
      message: v.message,
      published: v.id === row.publishedVersionId,
      current: v.id === head,
    }));
  }

  /** One version's fields, for comparing versions. Needs the same permission as the history. */
  versionContent(p: Principal, id: string, versionId: string): Data {
    const row = this.row(id);
    this.allow(p, {
      can: "see",
      table: row.type,
      to: `see the history of this ${this.one(row.type)}`,
      record: row,
    });
    return this.visible(
      this.fieldsOf(p, row).read,
      this.withoutRemoved(row.type, this.versionData(versionId, id)),
    );
  }

  /** The language an item is in, or the site's own for what isn't there. */
  localeOf(id: string | undefined): string {
    const row = id === undefined ? null : this.db.documents.find({ id }).first();
    return row?.locale ?? this.defaultLocale;
  }

  /** Every item of a type, such as to add up what's counted about them. */
  idsOfType(type: string): string[] {
    return this.db.documents
      .find({ type, deletedAt: { $exists: false } })
      .all()
      .map(({ id }) => id);
  }

  /** How many match, however many `query` would give at once. */
  count(p: Principal, type: string, options: Omit<FindOptions, "limit" | "skip"> = {}): number {
    const asked = this.askedAsKind(p, type, options);
    // Asked even when it can find nothing, so someone who may see none of them is refused.
    if (asked) return this.asKind(p, type, "drafts").count((asked.query ?? nothing) as Find);
    const { version, clauses, params } = this.matching(p, type, options);
    const [row] = this.db.ask<{ n: number }>(
      `SELECT count(*) AS n FROM documents d JOIN versions v ON v.id = ${version} WHERE ${clauses.join(" AND ")}`,
      ...params,
    );
    return row?.n ?? 0;
  }

  find(p: Principal, type: string, options: FindOptions = {}): Doc[] {
    const asked = this.askedAsKind(p, type, options);
    if (asked) return this.foundAsKind(p, type, options, asked);
    const def = this.typeDef(type);
    const { version, clauses, params } = this.matching(p, type, options);
    let order = "d.created_at DESC";
    const [[field, direction] = []] = Object.entries(options.sort ?? {});
    const way = direction === 1 ? "ASC" : "DESC";
    if (options.most) {
      const newest =
        def.fields[dateField]?.kind === "datetime"
          ? `COALESCE(${this.indexedColumn(def, type, dateField)}, d.created_at)`
          : "d.created_at";
      order = `${orderSql(options.most)} DESC, ${newest} DESC, d.id DESC`;
    } else if (this.ordersBySite(type, field) && options.after === undefined) {
      // The order the site gives all of a type (D-197). What has no place yet comes first and newest
      // first among posts, so a new post leads until someone places it, and last and oldest first
      // in everything else, so a new page joins the end.
      const posts = type === "posts";
      const site = this.may(p, "read", "branding")
        ? this.find(p, "branding", { limit: 1, fields: [] })[0]
        : null;
      params.push(JSON.stringify(site ? this.arranged(p, site.id, type) : []));
      const back = way === "ASC" ? "DESC" : "ASC";
      const date = def.fields[dateField]
        ? `COALESCE(${this.indexedColumn(def, type, dateField)}, d.created_at)`
        : "d.created_at";
      order = posts
        ? `COALESCE((SELECT min(key) FROM json_each(?) WHERE value = d.id), -1) ${way}, ${date} ${back}, d.id ${back}`
        : `COALESCE((SELECT min(key) FROM json_each(?) WHERE value = d.id), 1e9) ${way}, ${date} ${way}, d.id ${way}`;
    } else if (field && options.after === undefined && this.sees(p, type, field, !options.drafts)) {
      // Not fields, so a list of drafts can go by them too. A plugin names the title of its own types,
      // so only letters, digits and _ of that get into the query.
      const title = this.titleOf(type);
      const own: Record<string, string> = options.drafts
        ? {
            ...(def.fields.createdAt ? {} : { createdAt: "d.created_at" }),
            ...(def.fields.updatedAt ? {} : { updatedAt: "d.updated_at" }),
            [title]: `lower(json_extract(v.data, '$.${title.replace(/\W/g, "")}'))`,
          }
        : {};
      // Something that went live before dates were filled in goes by when it was made.
      const column = (name: string) =>
        own[name] ??
        (name === dateField
          ? `COALESCE(${this.indexedColumn(def, type, name)}, d.created_at)`
          : this.indexedColumn(def, type, name));
      if (def.fields[field]?.kind === "reference") {
        // As arranged in what they're filed under. What isn't in that order yet comes after it, oldest first.
        const under = options.query?.[field];
        if (typeof under !== "string") throw new ContentFlurryError("CF-QRY004", { field, type });
        params.push(JSON.stringify(this.arranged(p, under)));
        const date = def.fields[dateField] ? column(dateField) : "d.created_at";
        order = `COALESCE((SELECT min(key) FROM json_each(?) WHERE value = d.id), 1e9) ${way}, ${date} ${way}, d.id ${way}`;
      } else order = `${column(field)} ${way}, d.id ${way}`;
    }
    if (options.after !== undefined) {
      // Ids are in the order they were made, to the millisecond, and never change, so nothing is skipped or repeated
      // when items are added or edited between two steps.
      order = "d.id DESC";
      if (options.after) {
        clauses.push("d.id < ?");
        params.push(options.after);
      }
    }
    const limit = Math.min(
      Math.max(Math.trunc(options.limit ?? 50) || 1, 1),
      p.kind === "user" ? 1000 : 500,
    );
    const skip = Math.max(Math.trunc(options.skip ?? 0) || 0, 0);
    // With `fields`, SQLite picks those out, so a list of titles doesn't read every body into memory.
    const data = options.fields
      ? `(SELECT json_group_object(key, CASE type WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') ELSE value END)
           FROM json_each(v.data) WHERE key IN (SELECT value FROM json_each(?)))`
      : "v.data";
    const rows = this.db.ask<{ id: string; versionId: string }>(
      `SELECT d.id, v.id AS version_id FROM documents d JOIN versions v ON v.id = ${version}
         WHERE ${clauses.join(" AND ")} ORDER BY ${order} LIMIT ${limit} OFFSET ${skip}`,
      ...params,
    );
    // Read apart from the sorting, which would otherwise carry every text along.
    const texts = new Map(
      this.db
        .ask<{ id: string; data: string; createdAt: string }>(
          `SELECT id, ${data} AS data, COALESCE(edited_at, created_at) AS created_at FROM versions v WHERE id IN (SELECT value FROM json_each(?))`,
          ...(options.fields ? [JSON.stringify(options.fields)] : []),
          JSON.stringify(rows.map((r) => r.versionId)),
        )
        .map((v) => [v.id, v]),
    );
    const found = new Map(
      this.db.documents
        .find({ id: { $in: rows.map((r) => r.id) } })
        .all()
        .map((row) => [row.id, row]),
    );
    return rows.map((r) => {
      const row = found.get(r.id) ?? this.row(r.id);
      const version = texts.get(r.versionId);
      const data = JSON.parse(version?.data ?? "{}") as Data;
      return this.view(p, this.asDoc(row, r.versionId, data, version?.createdAt ?? ""), row);
    });
  }

  /**
   * What's asked of a kind that's never published, such as a form's messages, as a question for its
   * collection (D-253), or null for what only the SQL below answers yet. A query on a field they can't
   * see finds nothing, as it does there, and a sort by one is left out.
   */
  private askedAsKind(
    p: Principal,
    type: string,
    options: FindOptions,
  ): { query: Record<string, unknown> | null; sort: Record<string, 1 | -1> } | null {
    const def = this.typeDef(type);
    const { query = {}, sort = {}, locale = this.defaultLocale } = options;
    if (!options.drafts || !this.isPrivateType(type)) return null;
    if (options.most || options.after !== undefined) return null;
    if (options.search || options.author || options.state) return null;
    const [[by, way] = []] = Object.entries(sort);
    const indexed = (name: string) =>
      Boolean(def.fields[name]?.indexed || def.fields[name]?.unique);
    if (
      by &&
      !["createdAt", "updatedAt"].includes(by) &&
      (!indexed(by) || def.fields[by]?.kind === "reference")
    )
      return null;
    let hidden = false;
    const listed: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(query)) {
      if (name === "id" || name === "status") continue;
      const field = def.fields[name];
      if (!field || !indexed(name)) return null;
      if (field.kind === "reference") {
        if (
          isTest(value)
            ? Object.keys(value).some((t) => !["$in", "$ne", "$exists"].includes(t))
            : typeof value !== "string"
        )
          return null;
      }
      if (!this.sees(p, type, name)) hidden = true;
      // One of several: a plain value is one the list holds. Anything else, the SQL below answers.
      if (field && "many" in field && field.many) {
        if (isTest(value)) return null;
        listed[name] = { $has: value };
      }
    }
    const sees = by && (["createdAt", "updatedAt"].includes(by) || this.sees(p, type, by));
    return {
      query: hidden ? null : { ...query, ...listed, locale },
      sort: sees && by && way ? { [by]: way } : { createdAt: -1 },
    };
  }

  /** The items its collection finds, read like every other: their fields as saved, and only those `p` may read. */
  private foundAsKind(
    p: Principal,
    type: string,
    options: FindOptions,
    asked: { query: Record<string, unknown> | null; sort: Record<string, 1 | -1> },
  ): Doc[] {
    const limit = Math.min(
      Math.max(Math.trunc(options.limit ?? 50) || 1, 1),
      p.kind === "user" ? 1000 : 500,
    );
    const skip = Math.max(Math.trunc(options.skip ?? 0) || 0, 0);
    const kind = this.asKind(p, type, "drafts");
    const rows = kind.find({
      query: (asked.query ?? nothing) as Find,
      sort: asked.sort,
      limit,
      skip,
    });
    return rows.map((r) => {
      const row = this.row(String(r.id));
      const versionId = String(r.versionId);
      const data = this.versionData(versionId);
      const picked = options.fields
        ? Object.fromEntries(
            Object.entries(data).filter(([name]) => options.fields?.includes(name)),
          )
        : data;
      return this.view(p, this.asDoc(row, versionId, picked, this.versionEditedAt(versionId)), row);
    });
  }

  /** Whether `sort: { [field]: 1 }` on `type` follows the order the site gives all of it. */
  private ordersBySite(type: string, field: string | undefined): boolean {
    return field === siteOrder && !this.typeDef(type).fields[siteOrder];
  }

  /**
   * The order someone gave what's filed under this item, such as a category's posts, or with `type`,
   * the order the site keeps for all of that type.
   */
  private arranged(p: Principal, id: string, type?: string): string[] {
    try {
      const { data } = this.get(p, id);
      const kept = type
        ? (data.orders as Record<string, unknown> | undefined)?.[type]
        : data.postOrder;
      return Array.isArray(kept) ? kept.filter((x) => typeof x === "string") : [];
    } catch (err) {
      // One that isn't there, or isn't for them, has no order.
      if (isContentFlurryError(err)) return [];
      throw err;
    }
  }

  /** The items of a type that `p` can open and that have what `query` says, for a query with `d` and `v`. */
  private matching(p: Principal, type: string, options: FindOptions) {
    const def = this.typeDef(type);
    const scope = options.drafts ? this.requireDrafts(p, type) : this.liveScope(p, type);
    if (!scope) this.allow(p, { can: "read", table: type, to: `read ${this.one(type)}` });
    const version = options.drafts
      ? "COALESCE(d.draft_version_id, d.published_version_id)"
      : "d.published_version_id";
    const params: (string | number)[] = [type, options.locale ?? this.defaultLocale];
    const clauses = [
      "d.type = ?",
      "d.locale = ?",
      "d.deleted_at IS NULL",
      `${version} IS NOT NULL`,
    ];
    if (scope) {
      clauses.push(scope.sql);
      params.push(...scope.params);
    }
    if (!options.drafts) {
      const seen = this.seenSql(p, type);
      clauses.push(seen.sql);
      params.push(...seen.params);
    }
    const search = options.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      clauses.push("(json_extract(v.data, ?) LIKE ? ESCAPE '\\' OR d.slug LIKE ? ESCAPE '\\')");
      params.push(`$.${this.titleOf(type)}`, like, like);
    }
    if (options.author) {
      clauses.push("d.created_by = ?");
      params.push(options.author);
    }
    if (options.state) clauses.push(states[options.state]);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      const field = Object.hasOwn(def.fields, name) ? def.fields[name] : undefined;
      if (field?.kind === "reference") {
        // One of them is enough, such as a post in this category and others.
        const links = (to: string, not = "") => {
          clauses.push(
            `${not}EXISTS (SELECT 1 FROM refs r WHERE ${to}r.from_version_id = v.id AND r.field_path = ?)`,
          );
          params.push(name);
        };
        if (isTest(value))
          for (const [test, than] of testsOf(value, name, type)) {
            if (test === "$exists") {
              links("", than ? "" : "NOT ");
              continue;
            }
            if (test !== "$in" && test !== "$ne")
              throw new ContentFlurryError("CF-QRY005", { test, field: name, type });
            params.push(JSON.stringify([than].flat()));
            const listed = "r.to_id IN (SELECT value FROM json_each(?)) AND ";
            links(listed, test === "$ne" ? "NOT " : "");
          }
        else if (typeof value === "object" && value) {
          const [only, ...more] = linksTo(field);
          if (more.length)
            throw new ContentFlurryError("CF-QRY006", {
              type,
              verb: "find",
              reason: `\`${name}\` links to more than one type, so ask for its ids with $in instead of what they hold`,
            });
          const linked = this.matching(p, only ?? "", {
            // Not a comparison, so what the linked item holds.
            query: value as Query,
            ...(options.drafts ? { drafts: true } : {}),
            ...(options.locale ? { locale: options.locale } : {}),
          });
          params.push(...linked.params);
          links(
            `r.to_id IN (SELECT d.id FROM documents d JOIN versions v ON v.id = ${linked.version} WHERE ${linked.clauses.join(" AND ")}) AND `,
          );
        } else {
          params.push(String(value));
          links("r.to_id = ? AND ");
        }
      } else {
        // Only what's asked for with its drafts says which of them it is.
        const own = name === "id" ? "d.id" : name === "status" && options.drafts ? "d.status" : "";
        const column = own || this.indexedColumn(def, type, name);
        const many = field?.kind === "choice" && field.many;
        const compared = { kind: own ? "text" : (field?.kind ?? "text"), many };
        const add = (test: Comparison, than: unknown) => {
          if (many && !["is", "$in", "$ne", "$exists"].includes(test))
            throw new ContentFlurryError("CF-QRY005", { test, field: name, type });
          const { sql, values } = fieldTest(column, compared, test, than);
          clauses.push(sql);
          params.push(...values);
        };
        if (typeof value !== "object") add("is", value);
        else if (!isTest(value)) throw new ContentFlurryError("CF-QRY002", { field: name, type });
        else for (const [sign, than] of testsOf(value, name, type)) add(sign, than);
        if (own) continue;
      }
      if (!this.sees(p, type, name, !options.drafts)) clauses.push("0");
    }
    return { version, clauses, params };
  }

  /** The types a query looks at: its own, and those it looks through. A page is drawn again when one changes. */
  typesIn(type: string, query?: Query | null, sort?: FindOptions["sort"]): string[] {
    const [field = ""] = Object.keys(sort ?? {});
    if (this.types[type] && this.ordersBySite(type, field))
      return [...new Set([...this.typesIn(type, query), "branding"])];
    const by = this.types[type]?.fields[field];
    const through = Object.entries(query ?? {}).flatMap(([name, value]) => {
      const field = this.types[type]?.fields[name];
      return field?.kind === "reference" && typeof value === "object" && value && !isTest(value)
        ? linksTo(field).flatMap((to) => this.typesIn(to, value))
        : [];
    });
    return [...new Set([type, ...through, ...(by?.kind === "reference" ? linksTo(by) : [])])];
  }

  /** Everyone who made something of this type, drafts included, by name. */
  authors(p: Principal, type: string): { id: string; name: string }[] {
    this.typeDef(type);
    const scope = this.requireDrafts(p, type);
    const rows = this.db.ask<{ id: string }>(
      `SELECT DISTINCT d.created_by AS id FROM documents d
         JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND d.deleted_at IS NULL AND ${scope.sql}`,
      type,
      ...scope.params,
    );
    return rows
      .map(({ id }) => ({ id, name: this.authorName(p, id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * The name to show for whoever wrote something. Anyone signed in can see the names of the people
   * they work with; agents get the id. Someone erased shows as their placeholder.
   */
  authorName(p: Principal, id: string): string {
    if (p.kind !== "user") return id;
    return this.db.principals.find({ id }).first()?.name ?? "Unknown";
  }

  /**
   * The items of a type `p` can pick from, by name, newest first: drafts they may see by their
   * latest title, and otherwise what's live. `ids` narrows it to those.
   */
  choices(
    p: Principal,
    types: string | readonly string[],
    ids?: readonly string[],
    limit = 1000,
  ): { id: string; name: string }[] {
    // A link field can name several types, such as posts and pages: one list from all of them.
    if (typeof types !== "string")
      return types.flatMap((type) => this.choices(p, type, ids, limit)).slice(0, limit);
    const type = types;
    const def = this.typeDef(type);
    const scope = this.draftScope(p, type) ?? { sql: "1 = 0", params: [] };
    const liveScope = this.liveScope(p, type) ?? { sql: "1 = 0", params: [] };
    const seen = this.seenSql(p, type);
    const live = `CASE WHEN ${seen.sql} AND ${liveScope.sql} THEN d.published_version_id END`;
    const version = `CASE WHEN ${scope.sql} THEN COALESCE(d.draft_version_id, d.published_version_id) ELSE ${live} END`;
    const rows = this.db.ask<{
      id: string;
      data: string;
    }>(
      `SELECT d.id, v.data FROM documents d JOIN versions v ON v.id = ${version}
         WHERE d.type = ? AND d.deleted_at IS NULL AND ${ids ? "d.id IN (SELECT value FROM json_each(?))" : "d.locale = ?"}
         ORDER BY d.created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 1000)}`,
      ...scope.params,
      ...seen.params,
      ...liveScope.params,
      type,
      ids ? JSON.stringify(ids) : this.defaultLocale,
    );
    return rows.map((r) => {
      const data = JSON.parse(r.data) as Data;
      return {
        id: r.id,
        name: String(
          data[def.titleField ?? "title"] ?? this.withoutSensitive(type, data).name ?? r.id,
        ),
      };
    });
  }

  // ---------- sharing ----------

  /**
   * Who an item can be shared with, and whether it is. Someone can be given an item when their role
   * opens what's shared with them; `can` lists what that lets them do. Anyone it's already
   * shared with is listed even if their role no longer allows it, so it can be undone. Give a type
   * for an item that isn't saved yet. `null` when `p` can't share it.
   */
  sharing(
    p: Principal,
    on: string | { id: string },
  ): { id: string; name: string; shared: boolean; can: string[] }[] | null {
    const id = typeof on === "string" ? "" : on.id;
    const row = typeof on === "string" ? { type: on, createdBy: p.id } : this.row(id);
    if (!this.mayShare(p, row)) return null;
    const shared = new Set(
      this.db.shares
        .find({ documentId: id })
        .all()
        .map((r) => r.principalId),
    );
    const people = this.db.principals
      .find({ kind: "user", removedAt: { $exists: false }, id: { $ne: row.createdBy } })
      .oldest("name")
      .only("id", "name")
      .all();
    return people
      .map((person) => {
        const them = this.principal({ id: person.id, kind: "user", name: person.name });
        const verbs = (["see", "write", "publish", "delete"] as const).filter((verb) => {
          const now = this.permissionsFor(them, verb, row, { sharedWith: [] });
          const then = this.permissionsFor(them, verb, row, { sharedWith: [person.id] });
          return !now.length && then.length;
        });
        return { ...person, shared: shared.has(person.id), can: verbs };
      })
      .filter((person) => person.shared || person.can.length);
  }

  /** Share an item with exactly these people. Their roles decide what they can do with it. */
  share(p: Principal, id: string, people: readonly string[]): void {
    const row = this.row(id);
    const options = this.sharing(p, { id });
    if (!options)
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: `share this ${this.one(row.type)}`,
        permission: `share ${this.one(row.type)}`,
      });
    const wanted = new Set(people);
    this.change(() => {
      let changed = false;
      for (const person of options) {
        if (wanted.has(person.id) === person.shared) continue;
        changed = true;
        if (person.shared) this.db.shares.find({ documentId: id, principalId: person.id }).remove();
        else
          this.db.shares.add({
            documentId: id,
            principalId: person.id,
            createdBy: p.id,
            createdAt: this.now(),
          });
      }
      if (!changed) return;
      // By count, not name: the activity log outlives the people in it.
      const n = options.filter((o) => wanted.has(o.id)).length;
      this.audit(
        p,
        "content.share",
        id,
        n
          ? `Shared this ${this.one(row.type)} with ${n} ${n === 1 ? "person" : "people"}`
          : `Stopped sharing this ${this.one(row.type)}`,
      );
    });
  }

  /** The fields of an item, or of a new one of a type, that `p` can see and change. */
  fieldAccess(p: Principal, on: string | { id: string }): FieldAccess {
    return this.fieldsOf(
      p,
      typeof on === "string" ? { type: on, ...originOf(p) } : this.row(on.id),
    );
  }

  /** Everything a plugin collected in one of its types, to take somewhere else. Kept in the activity log. */
  exportCollected(p: Principal, type: string): Doc[] {
    if (!this.collectedTypes.has(type))
      throw new ContentFlurryError("CF-DOC005", {
        type,
        known: [...this.collectedTypes].join(", "),
      });
    const docs: Doc[] = [];
    for (let after = ""; ; ) {
      const step = this.find(p, type, { drafts: true, after, limit: 500 });
      docs.push(...step);
      after = step.at(-1)?.id ?? "";
      if (step.length < 500) break;
    }
    this.audit(p, "content.export", `type:${type}`, `Downloaded ${docs.length} of ${type}`);
    return docs;
  }

  /**
   * Drafts someone has to look at before they go live: written by Claude, a plugin, or a person
   * who can't publish what they wrote, and not already scheduled. Newest first, only types `p` can
   * see drafts of.
   */
  needsReview(p: Principal, limit = 20): { docs: { doc: Doc; by: string }[]; total: number } {
    // Plugin data (such as subscribers) isn't content to review.
    const types = Object.keys(this.types).filter(
      (t) => !this.collectedTypes.has(t) && this.holds(p, "see", t),
    );
    if (!types.length) return { docs: [], total: 0 };
    const people = this.db.principals.find({ kind: "user", removedAt: { $exists: false } }).all();
    const cannot = people.flatMap(({ id }) => {
      // Their roles, even while they're paused: what they left waiting still needs a look.
      const them: Principal = {
        id,
        kind: "user",
        name: "",
        ...this.withRoles(this.roleAssignments.all(id)),
      };
      const own = { createdBy: id };
      return types
        .filter((t) => this.holds(them, "write", t, own) && !this.holds(them, "publish", t, own))
        .map((t) => `${id} ${t}`);
    });
    const from = `FROM documents d JOIN versions v ON v.id = d.draft_version_id
      WHERE d.deleted_at IS NULL AND d.type IN (SELECT value FROM json_each(?))
        AND d.id NOT IN (SELECT document_id FROM schedules)
        AND (v.created_by LIKE 'agent:%' OR v.created_by LIKE 'plugin:%' OR
          v.created_by || ' ' || d.type IN (SELECT value FROM json_each(?)))`;
    const args = [JSON.stringify(types), JSON.stringify(cannot)];
    const total = this.db.ask<{ n: number }>(`SELECT count(*) AS n ${from}`, ...args)[0]?.n ?? 0;
    const rows = this.db.ask<{ id: string; createdBy: string }>(
      `SELECT d.id, v.created_by ${from} ORDER BY v.created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 100)}`,
      ...args,
    );
    return {
      docs: rows.map((r) => ({
        doc: this.view(p, this.load(r.id, "head")),
        by:
          r.createdBy.startsWith("agent:") && !r.createdBy.startsWith(keyIdPrefix)
            ? "Claude"
            : r.createdBy.startsWith("plugin:")
              ? `the ${r.createdBy.slice(7)} plugin`
              : this.authorName(p, r.createdBy),
      })),
      total,
    };
  }

  /** How many versions of each document are kept. */
  get versionLimit(): number {
    return this.keepVersions;
  }

  /** What kind of content an item is. */
  typeOf(id: string): string {
    return this.row(id).type;
  }

  /** Whether `p` can see drafts of this kind, so a list for them can hold some. */
  seesDraftsOf(p: Principal, type: string): boolean {
    return this.draftScope(p, type) !== null;
  }

  /** A kind that only people who work here read, such as messages from a form. It's never published. */
  isPrivateType(type: string): boolean {
    const def = this.types[type];
    return !def?.route && !def?.drafts && !Object.hasOwn(builtInTypes, type);
  }

  /** The ids of what has this slug, in any language and live or not, for a permission that names one. */
  idsAt(type: string, slug: string): string[] {
    return this.db.documents
      .find({ type, slug, deletedAt: { $exists: false } })
      .only("id")
      .all()
      .map(({ id }) => id);
  }

  bySlug(p: Principal, type: string, slug: string, locale?: string): Doc | null {
    return (
      this.find(p, type, { query: { slug }, limit: 1, ...(locale ? { locale } : {}) })[0] ?? null
    );
  }

  /** The group the page at a path is kept for, if any (D-212). */
  groupAt(path: string, locale = this.defaultLocale): string | null {
    const route = this.db.routes.find({ path, locale }).first();
    return (route && this.db.documents.find({ id: route.documentId }).first()?.forGroup) ?? null;
  }

  /** Resolve a public URL path to a published document or a redirect. */
  resolvePath(p: Principal, path: string, locale = this.defaultLocale): PathMatch {
    const route = this.db.routes.find({ path, locale }).first();
    const page = route && this.row(route.documentId);
    if (page && this.opens(p, page)) return { kind: "document", doc: this.get(p, page.id) };
    if (page) return { kind: page.audience === "members" ? "private" : "none" };
    const redirect = this.db.redirects.find({ fromPath: path, locale }).first();
    // Going on to a page for the team would tell anyone that it's there.
    const to = redirect && this.db.routes.find({ path: redirect.toPath, locale }).first();
    if (to) {
      const target = this.row(to.documentId);
      if (target.audience === "team" && !this.opens(p, target)) return { kind: "none" };
    }
    return redirect
      ? { kind: "redirect", to: redirect.toPath, status: redirect.status }
      : { kind: "none" };
  }

  /** Ids of live documents whose current version references `id`. */
  whereUsed(id: string): string[] {
    const rows = this.db.ask<{ id: string }>(
      `SELECT DISTINCT d.id FROM refs r JOIN documents d ON d.id = r.from_document_id
         WHERE r.to_id = ? AND d.deleted_at IS NULL
           AND r.from_version_id IN (d.published_version_id, d.draft_version_id)`,
      id,
    );
    return rows.map((r) => r.id);
  }

  private indexedColumn(def: ContentType, type: string, field: string): string {
    const f = Object.hasOwn(def.fields, field) ? def.fields[field] : undefined;
    if (!f)
      throw new ContentFlurryError("CF-QRY007", {
        field,
        type,
        near: didYouMean(field, Object.keys(def.fields)),
      });
    if (!(f.indexed || f.unique)) throw new ContentFlurryError("CF-QRY001", { field, type });
    // Field names are checked against the schema above, so interpolating them is safe.
    return field === "slug" ? "d.slug" : `json_extract(v.data, '$.${field}')`;
  }
}
