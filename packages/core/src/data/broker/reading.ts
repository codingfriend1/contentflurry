import type { TypeDef } from "@contentflurry/schema";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import type { Principal } from "../permissions.ts";
import { covers, ruleAllows } from "../role-rules.ts";
import { dateField, originOf, trashDays } from "./helpers.ts";
import { Images } from "./images.ts";
import type {
  Data,
  Doc,
  DocRow,
  FieldAccess,
  Origin,
  PathMatch,
  QueryOptions,
  TrashedItem,
  VersionInfo,
} from "./types.ts";

/** Reading content: one item, lists, what waits for review, and what lives at an address. */
export abstract class Reading extends Images {
  /** Who a page says it's by, or null. `data` is the version being looked at. */
  byline(p: Principal, id: string, data?: Data): string | null {
    const doc = this.get(p, id);
    return this.bylineOf(id, data ?? doc.data)?.name || null;
  }

  /**
   * The author chosen on the page, or else the public name of whoever made it. An imported page was
   * made by whoever ran the import, so without a chosen author it says nothing. `by` is the account.
   */
  protected bylineOf(id: string, data?: Data): { name: string; by: string | null } | null {
    const row = this.db
      .prepare(
        "SELECT d.type, d.created_by, v.data FROM documents d LEFT JOIN versions v ON v.id = d.published_version_id WHERE d.id = ?",
      )
      .get(id) as { type: string; created_by: string; data: string | null } | undefined;
    if (!row) return null;
    const own = this.publicName(row.created_by);
    const field = this.types[row.type]?.fields.author;
    const chosen = (data ?? (row.data ? (JSON.parse(row.data) as Data) : {})).author;
    if (field?.kind === "reference" && !field.many && typeof chosen === "string" && chosen) {
      const person = this.db
        .prepare(
          "SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.deleted_at IS NULL AND d.audience != 'members'",
        )
        .get(chosen) as { type: string; data: string } | undefined;
      const name = person && (JSON.parse(person.data) as Data)[this.titleOf(person.type) ?? "name"];
      if (typeof name !== "string" || !name) return null;
      return { name, by: own && own.toLowerCase() === name.toLowerCase() ? row.created_by : null };
    }
    if (this.db.prepare("SELECT 1 FROM imports WHERE local_id = ?").get(id)) return null;
    return { name: own, by: row.created_by };
  }

  /** The live title of a page with comments, or of its draft when it isn't live. */
  protected commentedTitle(id: string): string {
    const row = this.db
      .prepare(
        "SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = COALESCE(d.published_version_id, d.draft_version_id) WHERE d.id = ?",
      )
      .get(id) as { type: string; data: string } | undefined;
    const title = row && (JSON.parse(row.data) as Data)[this.titleOf(row.type) ?? "title"];
    return typeof title === "string" && title ? title : "A page without a title";
  }

  /** What's in the trash that `p` could have put there, last deleted first. */
  trashed(p: Principal): TrashedItem[] {
    return Object.keys(this.types)
      .flatMap((type) => {
        const scope = this.draftScope(p, type);
        if (!scope) return [];
        const rows = this.db
          .prepare(
            `SELECT d.*, v.data FROM documents d JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
             WHERE d.type = ? AND d.deleted_at IS NOT NULL AND ${scope.sql}`,
          )
          .all(type, ...scope.params) as unknown as (DocRow & {
          deleted_at: string;
          data: string;
        })[];
        return rows
          .filter((row) => this.holds(p, `content:delete:${type}`, row))
          .map((row) => {
            const data = JSON.parse(row.data) as Data;
            return {
              id: row.id,
              type,
              title: textOf(data[this.titleOf(type)] ?? data.name),
              wasLive: row.published_version_id !== null,
              deletedAt: row.deleted_at,
              goesAt: new Date(Date.parse(row.deleted_at) + trashDays * 86_400_000).toISOString(),
            };
          });
      })
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || b.id.localeCompare(a.id));
  }

  protected trashedRow(p: Principal, id: string, action: string): DocRow {
    const row = this.db
      .prepare("SELECT * FROM documents WHERE id = ? AND deleted_at IS NOT NULL")
      .get(id) as DocRow | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC010");
    this.require(p, `content:delete:${row.type}`, `${action} this ${row.type}`, row);
    return row;
  }

  /**
   * Whether a preview link made by someone still works: they can open the draft now, and see every
   * field a preview shows. A link carries its maker's access, so it ends when theirs does.
   */
  mayPreview(by: string, id: string): boolean {
    const [makerId = "", forId] = by.split("+");
    const maker = this.db
      .prepare("SELECT kind FROM principals WHERE id = ? AND removed_at IS NULL")
      .get(makerId) as { kind: Principal["kind"] } | undefined;
    const item = this.db
      .prepare("SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NULL")
      .get(id);
    if (!maker || !item) return false;
    const p = this.principal({
      id: makerId,
      kind: maker.kind,
      name: "",
      ...(forId ? { for: { id: forId } } : {}),
    });
    return this.may(p, "readDrafts", { id }) && this.fieldAccess(p, { id }).read === "all";
  }

  /** Who a preview link is made by. One an agent makes for someone stops working when either loses access. */
  previewMaker(p: Principal): string {
    return p.for ? `${p.id}+${p.for.id}` : p.id;
  }

  /** Whether the owner has a plugin turned on, for telling whoever writes. Says nothing else about it. */
  pluginIsOn(name: string): boolean {
    return Boolean(
      this.db.prepare("SELECT 1 FROM plugins WHERE name = ? AND status = 'active'").get(name),
    );
  }

  get(p: Principal, id: string, options: { draft?: boolean } = {}): Doc {
    const row = this.row(id);
    if (options.draft) {
      this.require(p, `content:readDrafts:${row.type}`, `see drafts of this ${row.type}`, row);
      return this.view(p, this.load(id, "head"));
    }
    this.require(p, `content:read:${row.type}`, `read ${row.type}`);
    // The same answer for one that isn't live and one that only members can open.
    if (!row.published_version_id || !this.opens(p, row))
      throw new ContentFlurryError("CF-DOC001", { what: row.type, id });
    return this.view(p, this.load(id, "published"));
  }

  history(p: Principal, id: string): VersionInfo[] {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see the history of this ${row.type}`, row);
    const head = row.draft_version_id ?? row.published_version_id;
    const rows = this.db
      .prepare(
        "SELECT id, created_by, created_at, message FROM versions WHERE document_id = ? ORDER BY rowid DESC",
      )
      .all(id) as { id: string; created_by: string; created_at: string; message: string | null }[];
    return rows.map((v) => ({
      id: v.id,
      createdBy: v.created_by,
      createdAt: v.created_at,
      message: v.message,
      published: v.id === row.published_version_id,
      current: v.id === head,
    }));
  }

  /** One version's fields, for comparing versions. Needs the same permission as the history. */
  versionContent(p: Principal, id: string, versionId: string): Data {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see the history of this ${row.type}`, row);
    return this.visible(this.fieldsOf(p, row).read, this.versionData(versionId, id));
  }

  query(p: Principal, type: string, options: QueryOptions = {}): Doc[] {
    const def = this.typeDef(type);
    const scope = options.drafts ? this.requireDrafts(p, type) : null;
    if (!scope) this.require(p, `content:read:${type}`, `read ${type}`);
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
    } else if (!this.seesMembersOnly(p, type)) clauses.push("d.audience = 'everyone'");
    for (const [field, value] of Object.entries(options.where ?? {})) {
      // One of them is enough, such as a post in this category and others.
      if (Object.hasOwn(def.fields, field) && def.fields[field]?.kind === "reference") {
        clauses.push(
          "EXISTS (SELECT 1 FROM refs r WHERE r.to_id = ? AND r.from_version_id = v.id AND r.field_path = ?)",
        );
        params.push(String(value), field);
      } else {
        clauses.push(`${this.indexedColumn(def, type, field)} = ?`);
        params.push(typeof value === "boolean" ? Number(value) : value);
      }
      if (!this.sees(p, type, field)) clauses.push("0");
    }
    let order = "d.created_at DESC";
    if (options.orderBy && this.sees(p, type, options.orderBy[0])) {
      const [field, dir] = options.orderBy;
      const way = dir === "asc" ? "ASC" : "DESC";
      // Something that went live before dates were filled in goes by when it was made.
      const column = this.indexedColumn(def, type, field);
      order = `${field === dateField ? `COALESCE(${column}, d.created_at)` : column} ${way}, d.id ${way}`;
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
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    const rows = this.db
      .prepare(
        `SELECT d.id FROM documents d JOIN versions v ON v.id = ${version}
         WHERE ${clauses.join(" AND ")} ORDER BY ${order} LIMIT ${limit}`,
      )
      .all(...params) as { id: string }[];
    return rows.map((r) => this.view(p, this.load(r.id, options.drafts ? "head" : "published")));
  }

  /** Whose an item is: the author chosen on it, or else whoever made it. For a query with `d` and `v`. */
  private authorSql(p: Principal, type: string): string {
    const f = this.sees(p, type, "author") ? this.types[type]?.fields.author : undefined;
    return f?.kind === "reference" && !f.many
      ? "COALESCE(json_extract(v.data, '$.author'), d.created_by)"
      : "d.created_by";
  }

  /** Everyone who is the author of something of this type, drafts included, by name. */
  authors(p: Principal, type: string): { id: string; name: string }[] {
    this.typeDef(type);
    const scope = this.requireDrafts(p, type);
    const rows = this.db
      .prepare(
        `SELECT DISTINCT ${this.authorSql(p, type)} AS id FROM documents d
         JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND d.deleted_at IS NULL AND ${scope.sql}`,
      )
      .all(type, ...scope.params) as { id: string }[];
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
    const person = this.db.prepare("SELECT name FROM principals WHERE id = ?").get(id) as
      | { name: string }
      | undefined;
    if (person) return person.name;
    const row = this.db.prepare("SELECT type FROM documents WHERE id = ?").get(id) as
      | { type: string }
      | undefined;
    return (row && this.choices(p, row.type, [id])[0]?.name) ?? "Unknown";
  }

  /**
   * The items of a type `p` can pick from, by name, newest first: drafts they may see by their
   * latest title, and otherwise what's live. `ids` narrows it to those.
   */
  choices(
    p: Principal,
    type: string,
    ids?: readonly string[],
    limit = 1000,
  ): { id: string; name: string }[] {
    const def = this.typeDef(type);
    const scope = this.draftScope(p, type) ?? { sql: "1 = 0", params: [] };
    const live = !this.holds(p, `content:read:${type}`)
      ? "NULL"
      : this.seesMembersOnly(p, type)
        ? "d.published_version_id"
        : "CASE WHEN d.audience = 'everyone' THEN d.published_version_id END";
    const version = `CASE WHEN ${scope.sql} THEN COALESCE(d.draft_version_id, d.published_version_id) ELSE ${live} END`;
    const rows = this.db
      .prepare(
        `SELECT d.id, v.data FROM documents d JOIN versions v ON v.id = ${version}
         WHERE d.type = ? AND d.deleted_at IS NULL AND ${ids ? "d.id IN (SELECT value FROM json_each(?))" : "d.locale = ?"}
         ORDER BY d.created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 1000)}`,
      )
      .all(...scope.params, type, ids ? JSON.stringify(ids) : this.defaultLocale) as {
      id: string;
      data: string;
    }[];
    return rows.map((r) => {
      const data = JSON.parse(r.data) as Data;
      return { id: r.id, name: String(data[def.title ?? "title"] ?? data.name ?? r.id) };
    });
  }

  // ---------- sharing ----------

  /**
   * Who an item can be shared with, and whether it is. Someone can be given an item when their role
   * says "Shared with them" for its type; `can` lists what that lets them do. Anyone it's already
   * shared with is listed even if their role no longer allows it, so it can be undone. Give a type
   * for an item that isn't saved yet. `null` when `p` can't share it.
   */
  sharing(
    p: Principal,
    item: { id: string } | { type: string },
  ): { id: string; name: string; shared: boolean; can: string[] }[] | null {
    const id = "id" in item ? item.id : "";
    const row = "id" in item ? this.row(item.id) : { type: item.type, created_by: p.id };
    if (!this.mayShare(p, row)) return null;
    const shared = new Set(
      (
        this.db.prepare("SELECT principal_id FROM shares WHERE document_id = ?").all(id) as {
          principal_id: string;
        }[]
      ).map((r) => r.principal_id),
    );
    const people = this.db
      .prepare(
        "SELECT id, name FROM principals WHERE kind = 'user' AND removed_at IS NULL AND id != ? ORDER BY name",
      )
      .all(row.created_by) as { id: string; name: string }[];
    return people
      .map((person) => {
        const them = this.principal({ id: person.id, kind: "user", name: person.name });
        const verbs = ["readDrafts", "write", "publish", "delete"].filter((verb) => {
          const wanted = `content:${verb}:${row.type}`;
          const reaches = (shared: boolean) =>
            this.decide(them, wanted, false, shared).allowed ||
            this.rulesFor(them, row, { own: false, shared }).some((r) => ruleAllows(r, verb));
          return !reaches(false) && reaches(true);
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
        action: `share this ${row.type}`,
        permission: `content:write:${row.type}`,
      });
    const wanted = new Set(people);
    this.tx(() => {
      let changed = false;
      for (const person of options) {
        if (wanted.has(person.id) === person.shared) continue;
        changed = true;
        if (person.shared)
          this.db
            .prepare("DELETE FROM shares WHERE document_id = ? AND principal_id = ?")
            .run(id, person.id);
        else
          this.db
            .prepare(
              "INSERT INTO shares (document_id, principal_id, created_by, created_at) VALUES (?, ?, ?, ?)",
            )
            .run(id, person.id, p.id, this.now());
      }
      if (!changed) return;
      // By count, not name: the activity log outlives the people in it.
      const n = options.filter((o) => wanted.has(o.id)).length;
      this.audit(
        p,
        "content.share",
        id,
        n
          ? `Shared this ${row.type} with ${n} ${n === 1 ? "person" : "people"}`
          : `Stopped sharing this ${row.type}`,
      );
    });
  }

  /**
   * Whether `p` may do this to an item, so a page can leave out what would be refused. Give a type
   * for an item that isn't saved yet. The action itself checks again.
   */
  may(
    p: Principal,
    verb: "create" | "readDrafts" | "write" | "publish" | "delete",
    item: { id: string } | { type: string },
  ): boolean {
    const row = "id" in item ? this.row(item.id) : undefined;
    const it: Origin & { type: string } = row ?? {
      ...originOf(p),
      type: "type" in item ? item.type : "",
    };
    if (verb === "create") {
      const opens = (q: Principal): boolean =>
        (q.limits ?? []).every(opens) &&
        (this.plainAlone(q, `content:write:${it.type}`, it) ||
          this.rulesFor(q, it).some((r) => covers(r.edit, this.titleOf(it.type))));
      return opens(p);
    }
    return (
      this.holds(p, `content:${verb}:${it.type}`, it) &&
      (verb !== "publish" || !row || this.othersWaiting(p, row) === null)
    );
  }

  /** The fields of an item, or of a new one of a type, that `p` can see and change. */
  fieldAccess(p: Principal, item: { id: string } | { type: string }): FieldAccess {
    return this.fieldsOf(p, "id" in item ? this.row(item.id) : { type: item.type, ...originOf(p) });
  }

  /**
   * A page of documents for the admin's lists: drafts included, searched by title or slug,
   * filtered by where they stand, newest change first unless sorted otherwise.
   */
  browse(
    p: Principal,
    type: string,
    options: {
      search?: string;
      status?: "draft" | "live" | "changes" | "scheduled" | "unpublished";
      /** Only items linked to this id through the named field (such as `categories`), or to nothing ("none"). */
      linked?: Record<string, string>;
      /** Only items by this author: an id from `authors`. */
      author?: string;
      sort?: "updated" | "created" | "title";
      page?: number;
      pageSize?: number;
      locale?: string;
    } = {},
  ): { docs: Doc[]; total: number; scheduled: Set<string> } {
    const def = this.typeDef(type);
    const scope = this.requireDrafts(p, type);
    const titleField = def.title ?? "title";
    const head = "COALESCE(d.draft_version_id, d.published_version_id)";
    const clauses = [
      "d.type = ?",
      "d.locale = ?",
      "d.deleted_at IS NULL",
      `${head} IS NOT NULL`,
      scope.sql,
    ];
    const params: (string | number)[] = [
      type,
      options.locale ?? this.defaultLocale,
      ...scope.params,
    ];
    const search = options.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      clauses.push(`(json_extract(v.data, ?) LIKE ? ESCAPE '\\' OR d.slug LIKE ? ESCAPE '\\')`);
      params.push(`$.${titleField}`, like, like);
    }
    for (const [field, id] of Object.entries(options.linked ?? {})) {
      const f = Object.hasOwn(def.fields, field) ? def.fields[field] : undefined;
      if (f?.kind !== "reference") continue;
      // Filtering by a hidden field would give away what's in it.
      if (!this.sees(p, type, field)) clauses.push("0");
      // One link is stored as an id and several as a list; json_each reads both.
      const links = "SELECT 1 FROM json_each(v.data, ?) WHERE value";
      if (id === "none") {
        clauses.push(`NOT EXISTS (${links} IS NOT NULL)`);
        params.push(`$."${field}"`);
      } else {
        clauses.push(`EXISTS (${links} = ?)`);
        params.push(`$."${field}"`, id);
      }
    }
    if (options.author) {
      clauses.push(`${this.authorSql(p, type)} = ?`);
      params.push(options.author);
    }
    const scheduledIds = "SELECT document_id FROM schedules";
    switch (options.status) {
      case "draft":
        clauses.push("d.published_version_id IS NULL", `d.id NOT IN (${scheduledIds})`);
        break;
      case "live":
        clauses.push("d.published_version_id IS NOT NULL AND d.draft_version_id IS NULL");
        break;
      case "changes":
        clauses.push("d.published_version_id IS NOT NULL AND d.draft_version_id IS NOT NULL");
        break;
      case "scheduled":
        clauses.push(`d.id IN (${scheduledIds})`);
        break;
      case "unpublished":
        clauses.push("d.status = 'archived'");
        break;
    }
    const order =
      options.sort === "title"
        ? `lower(json_extract(v.data, '$.${titleField.replace(/[^\w]/g, "")}')) ASC, d.id`
        : options.sort === "created"
          ? "d.created_at DESC, d.id"
          : "d.updated_at DESC, d.id";
    const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 1000);
    const pageNo = Math.max(options.page ?? 1, 1);
    const from = `FROM documents d JOIN versions v ON v.id = ${head} WHERE ${clauses.join(" AND ")}`;
    const total = (this.db.prepare(`SELECT count(*) AS n ${from}`).get(...params) as { n: number })
      .n;
    const rows = this.db
      .prepare(
        `SELECT d.id ${from} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(pageNo - 1) * pageSize}`,
      )
      .all(...params) as { id: string }[];
    const scheduled = new Set(
      (
        this.db
          .prepare(`${scheduledIds} WHERE document_id IN (SELECT value FROM json_each(?))`)
          .all(JSON.stringify(rows.map((r) => r.id))) as { document_id: string }[]
      ).map((r) => r.document_id),
    );
    return { docs: rows.map((r) => this.view(p, this.load(r.id, "head"))), total, scheduled };
  }

  /** Everything a plugin collected in one of its types, to take somewhere else. Kept in the activity log. */
  exportCollected(p: Principal, type: string): Doc[] {
    if (!this.privateTypes.has(type))
      throw new ContentFlurryError("CF-DOC005", { type, known: [...this.privateTypes].join(", ") });
    const docs: Doc[] = [];
    for (let page = 1; ; page++) {
      const found = this.browse(p, type, { sort: "created", page, pageSize: 1000 });
      docs.push(...found.docs);
      if (!found.docs.length || docs.length >= found.total) break;
    }
    this.audit(p, "content.export", `type:${type}`, `Downloaded ${docs.length} of ${type}`);
    return docs;
  }

  /**
   * Drafts someone has to look at before they go live: written by Claude, a plugin, or a person
   * who can't publish what they wrote, and not already scheduled. Newest first, only types `p` can
   * see drafts of, and never agents' private types.
   */
  needsReview(p: Principal, limit = 20): { docs: { doc: Doc; by: string }[]; total: number } {
    // Plugin data (such as subscribers) isn't content to review.
    const types = Object.keys(this.types).filter(
      (t) => !this.privateTypes.has(t) && this.allowed(p, `content:readDrafts:${t}`),
    );
    if (!types.length) return { docs: [], total: 0 };
    const people = this.db
      .prepare("SELECT id FROM principals WHERE kind = 'user' AND removed_at IS NULL")
      .all() as { id: string }[];
    const cannot = people.flatMap(({ id }) => {
      // Their roles, even while they're paused: what they left waiting still needs a look.
      const them: Principal = { id, kind: "user", name: "", ...this.withRoles(this.rolesOf(id)) };
      const own = { created_by: id };
      return types
        .filter(
          (t) =>
            this.holds(them, `content:write:${t}`, own) &&
            !this.holds(them, `content:publish:${t}`, own),
        )
        .map((t) => `${id} ${t}`);
    });
    const from = `FROM documents d JOIN versions v ON v.id = d.draft_version_id
      WHERE d.deleted_at IS NULL AND d.type IN (SELECT value FROM json_each(?))
        AND d.id NOT IN (SELECT document_id FROM schedules)
        AND (v.created_by LIKE 'agent:%' OR v.created_by LIKE 'plugin:%' OR
          v.created_by || ' ' || d.type IN (SELECT value FROM json_each(?)))`;
    const args = [JSON.stringify(types), JSON.stringify(cannot)];
    const total = (this.db.prepare(`SELECT count(*) AS n ${from}`).get(...args) as { n: number }).n;
    const rows = this.db
      .prepare(
        `SELECT d.id, v.created_by ${from} ORDER BY v.created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 100)}`,
      )
      .all(...args) as { id: string; created_by: string }[];
    return {
      docs: rows.map((r) => ({
        doc: this.view(p, this.load(r.id, "head")),
        by:
          r.created_by.startsWith("agent:") && !r.created_by.startsWith(keyIdPrefix)
            ? "Claude"
            : r.created_by.startsWith("plugin:")
              ? `the ${r.created_by.slice(7)} plugin`
              : this.authorName(p, r.created_by),
      })),
      total,
    };
  }

  /** The soonest scheduled publishes `p` can see. */
  upcoming(p: Principal, limit = 5): { doc: Doc; at: string }[] {
    const rows = this.db
      .prepare("SELECT document_id, publish_at FROM schedules ORDER BY publish_at LIMIT 100")
      .all() as { document_id: string; publish_at: string }[];
    const out: { doc: Doc; at: string }[] = [];
    for (const r of rows) {
      const doc = this.load(r.document_id, "head");
      if (
        this.privateTypes.has(doc.type) ||
        !this.holds(p, `content:readDrafts:${doc.type}`, this.row(r.document_id))
      )
        continue;
      out.push({ doc: this.view(p, doc), at: r.publish_at });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** How many versions of each document are kept. */
  get versionLimit(): number {
    return this.keepVersions;
  }

  bySlug(p: Principal, type: string, slug: string, locale?: string): Doc | null {
    return (
      this.query(p, type, { where: { slug }, limit: 1, ...(locale ? { locale } : {}) })[0] ?? null
    );
  }

  /** Resolve a public URL path to a published document or a redirect. */
  resolvePath(p: Principal, path: string, locale = this.defaultLocale): PathMatch {
    const route = this.db
      .prepare("SELECT document_id FROM routes WHERE path = ? AND locale = ?")
      .get(path, locale) as { document_id: string } | undefined;
    if (route && !this.opens(p, this.row(route.document_id))) return { kind: "private" };
    if (route) return { kind: "document", doc: this.get(p, route.document_id) };
    const redirect = this.db
      .prepare("SELECT to_path, status FROM redirects WHERE from_path = ? AND locale = ?")
      .get(path, locale) as { to_path: string; status: number } | undefined;
    return redirect
      ? { kind: "redirect", to: redirect.to_path, status: redirect.status }
      : { kind: "none" };
  }

  /** Ids of live documents whose current version references `id`. */
  whereUsed(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.id FROM refs r JOIN documents d ON d.id = r.from_document_id
         WHERE r.to_id = ? AND d.deleted_at IS NULL
           AND r.from_version_id IN (d.published_version_id, d.draft_version_id)`,
      )
      .all(id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  private indexedColumn(def: TypeDef, type: string, field: string): string {
    const f = def.fields[field];
    if (!f || !(f.indexed || f.unique)) throw new ContentFlurryError("CF-QRY001", { field, type });
    // Field names are checked against the schema above, so interpolating them is safe.
    return field === "slug" ? "d.slug" : `json_extract(v.data, '$.${field}')`;
  }
}
