import { randomUUID } from "node:crypto";
import type { Plain } from "@contentflurry/query/compare";
import type { Database } from "./database.ts";

/**
 * Where comments are kept: as items of the type `comments`, in documents and versions like any other
 * content (D-251). A waiting comment is a draft, one that shows is published, and a removed one is in
 * the trash. Changing its words saves a new version, so the earlier wording stays in its history.
 * Everything else, such as whose it is, is changed in every version, so forgetting someone reaches
 * the history too.
 *
 * Only `Comments` uses this. Nothing else reads these items: the broker's own reading refuses them.
 */
export const commentType = "comments";

export type CommentStatus = "waiting" | "shown" | "removed";

/** A comment as `Comments` works with it. */
export interface CommentRow {
  id: string;
  /** The page it's under. */
  documentId: string;
  parentId: string | null;
  memberId: string | null;
  /** From an old site, until someone signs in with this address. */
  email: string | null;
  /** Someone who runs the site wrote it. */
  principalId: string | null;
  staff: boolean;
  staffRole: "author" | "editor" | "team" | null;
  name: string;
  body: string;
  status: CommentStatus;
  at: string;
  editedAt: string | null;
  removedAt: string | null;
  /** What it answers, until whoever wrote that has been told. */
  tells: string | null;
}

type NewComment = Omit<
  CommentRow,
  | "editedAt"
  | "removedAt"
  | "email"
  | "memberId"
  | "principalId"
  | "parentId"
  | "staffRole"
  | "tells"
> &
  Partial<CommentRow>;

/** What a comment says, in its versions. Named as an ordinary type's fields would be. */
interface Said {
  on: string;
  replyTo: string | null;
  member: string | null;
  email: string | null;
  principal: string | null;
  staff: boolean;
  role: CommentRow["staffRole"];
  name: string;
  text: string;
  tells: string | null;
  editedAt: string | null;
}

const saidOf = (r: Omit<CommentRow, "id" | "status" | "at" | "removedAt">): Said => ({
  on: r.documentId,
  replyTo: r.parentId,
  member: r.memberId,
  email: r.email,
  principal: r.principalId,
  staff: r.staff,
  role: r.staffRole,
  name: r.name,
  text: r.body,
  tells: r.tells,
  editedAt: r.editedAt,
});

/** The parts of a row that are kept in what it says, by their names there. */
const keyOf: Partial<Record<keyof CommentRow, keyof Said>> = {
  documentId: "on",
  parentId: "replyTo",
  memberId: "member",
  email: "email",
  principalId: "principal",
  staff: "staff",
  staffRole: "role",
  name: "name",
  body: "text",
  tells: "tells",
  editedAt: "editedAt",
};
/** Changing these is a new version. */
const wording = new Set<keyof CommentRow>(["name", "body"]);

interface Stored {
  id: string;
  locale: string;
  publishedVersionId: string | null;
  draftVersionId: string | null;
  createdAt: string;
  deletedAt: string | null;
  data: string;
}

const rowOf = (s: Stored): CommentRow => {
  const said = JSON.parse(s.data) as Said;
  return {
    id: s.id,
    documentId: said.on,
    parentId: said.replyTo ?? null,
    memberId: said.member ?? null,
    email: said.email ?? null,
    principalId: said.principal ?? null,
    staff: said.staff === true,
    staffRole: said.role ?? null,
    name: said.name ?? "",
    body: said.text ?? "",
    status: s.deletedAt ? "removed" : s.publishedVersionId ? "shown" : "waiting",
    at: s.createdAt,
    editedAt: said.editedAt ?? null,
    removedAt: s.deletedAt,
    tells: said.tells ?? null,
  };
};

type Wanted = Plain | null | { [test: string]: unknown };
export type CommentQuery = Partial<Record<keyof CommentRow, Wanted>>;

/** Whether one value passes what was asked: a value, or tests such as `{ $ne: "removed" }`. */
function passes(value: unknown, wanted: Wanted): boolean {
  if (wanted === null || typeof wanted !== "object") return (value ?? null) === wanted;
  return Object.entries(wanted).every(([test, than]) => {
    const v = value ?? null;
    switch (test) {
      case "$exists":
        return (v !== null) === than;
      case "$ne":
        return v !== than;
      case "$in":
        return Array.isArray(than) && than.includes(v);
      case "$gt":
        return v !== null && (v as Plain) > (than as Plain);
      case "$gte":
        return v !== null && (v as Plain) >= (than as Plain);
      case "$lt":
        return v !== null && (v as Plain) < (than as Plain);
      case "$lte":
        return v !== null && (v as Plain) <= (than as Plain);
      default:
        return false;
    }
  });
}

/** Comments that match, to read, change or delete. */
export class FoundComments {
  readonly #store: CommentStore;
  readonly #query: CommentQuery;
  #order: { field: keyof CommentRow; newest: boolean } | null = null;
  #limit = Number.POSITIVE_INFINITY;

  constructor(store: CommentStore, query: CommentQuery) {
    this.#store = store;
    this.#query = query;
  }

  newest(field: keyof CommentRow): this {
    this.#order = { field, newest: true };
    return this;
  }

  oldest(field: keyof CommentRow): this {
    this.#order = { field, newest: false };
    return this;
  }

  limit(n: number): this {
    this.#limit = n;
    return this;
  }

  all(): CommentRow[] {
    const rows = this.#store.matching(this.#query);
    const order = this.#order;
    // At the same moment, the one added last is the newest.
    if (order?.newest) rows.reverse();
    if (order)
      rows.sort((a, b) => {
        const x = String(a[order.field] ?? "");
        const y = String(b[order.field] ?? "");
        return order.newest ? y.localeCompare(x) : x.localeCompare(y);
      });
    return rows.slice(0, this.#limit);
  }

  each(): CommentRow[] {
    return this.all();
  }

  first(): CommentRow | null {
    return this.all()[0] ?? null;
  }

  any(): boolean {
    return this.first() !== null;
  }

  count(): number {
    return this.all().length;
  }

  /** Change every one that matches. Returns how many. */
  set(patch: Partial<CommentRow>): number {
    const rows = this.all();
    for (const row of rows) this.#store.change(row, patch);
    return rows.length;
  }

  /** Delete them for good, with their history. Returns how many. */
  remove(): number {
    const rows = this.all();
    for (const row of rows) this.#store.drop(row.id);
    return rows.length;
  }
}

export class CommentStore {
  readonly #db: Database;
  readonly #now: () => string;

  constructor(db: Database, now: () => string) {
    this.#db = db;
    this.#now = now;
  }

  find(query: CommentQuery = {}): FoundComments {
    return new FoundComments(this, query);
  }

  /** Every comment that matches. What can be asked of the database is, and the rest is checked here. */
  matching(query: CommentQuery): CommentRow[] {
    const clauses = ["d.type = ?"];
    const params: (string | null)[] = [commentType];
    const plain = (wanted: Wanted | undefined): wanted is string =>
      typeof wanted === "string" && wanted !== "";
    if (plain(query.id)) {
      clauses.push("d.id = ?");
      params.push(query.id);
    }
    for (const [field, key] of [
      ["documentId", "on"],
      ["memberId", "member"],
      ["email", "email"],
      ["principalId", "principal"],
    ] as const) {
      const wanted = query[field];
      if (plain(wanted)) {
        clauses.push(`json_extract(v.data, '$.${key}') = ?`);
        params.push(wanted);
      }
    }
    const stored = this.#db.ask<Stored>(
      `SELECT d.id, d.locale, d.published_version_id, d.draft_version_id, d.created_at, d.deleted_at, v.data
       FROM documents d JOIN versions v ON v.id = COALESCE(d.published_version_id, d.draft_version_id)
       WHERE ${clauses.join(" AND ")} ORDER BY d.rowid`,
      ...params,
    );
    return stored
      .map(rowOf)
      .filter((row) =>
        Object.entries(query).every(([field, wanted]) =>
          passes(row[field as keyof CommentRow], wanted as Wanted),
        ),
      );
  }

  add(row: NewComment): void {
    const full: CommentRow = {
      email: null,
      memberId: null,
      principalId: null,
      parentId: null,
      staffRole: null,
      tells: null,
      editedAt: null,
      removedAt: null,
      ...row,
    };
    const version = randomUUID();
    const shown = full.status === "shown";
    const locale =
      this.#db.documents.find({ id: full.documentId }).only("locale").first()?.locale ?? "";
    this.#db.documents.add({
      id: full.id,
      type: commentType,
      locale,
      status: shown ? "published" : "draft",
      slug: null,
      audience: "everyone",
      publishedVersionId: shown ? version : null,
      draftVersionId: shown ? null : version,
      // Who wrote it is in what it says. As the documents' author, staff would find answers among
      // what they made, and a member isn't one of the people who make things here.
      createdBy: "system:comments",
      agentId: null,
      createdAt: full.at,
      updatedAt: full.editedAt ?? full.at,
      deletedAt: full.status === "removed" ? (full.removedAt ?? full.at) : null,
      forGroup: null,
    });
    this.#db.versions.add({
      id: version,
      documentId: full.id,
      data: saidOf(full) as unknown as Record<string, unknown>,
      createdBy: "system:comments",
      createdAt: full.at,
      message: null,
      parentVersionId: null,
      editedAt: null,
    });
  }

  /** Add it unless there's one with its id already. Returns whether it was added. */
  addOnce(row: NewComment): boolean {
    if (this.#db.documents.find({ id: row.id }).any()) return false;
    this.add(row);
    return true;
  }

  /** @internal Change one comment as `FoundComments.set` asks. */
  change(row: CommentRow, patch: Partial<CommentRow>): void {
    const now = this.#now();
    const next: CommentRow = { ...row, ...patch };
    const doc = this.#db.documents.find({ id: row.id }).first();
    if (!doc) return;
    let head = doc.publishedVersionId ?? doc.draftVersionId ?? "";
    const reworded = Object.keys(patch).some(
      (k) =>
        wording.has(k as keyof CommentRow) &&
        patch[k as keyof CommentRow] !== row[k as keyof CommentRow],
    );
    if (reworded) {
      const version = randomUUID();
      this.#db.versions.add({
        id: version,
        documentId: row.id,
        data: saidOf(next) as unknown as Record<string, unknown>,
        createdBy: "system:comments",
        createdAt: now,
        message: null,
        parentVersionId: head || null,
        editedAt: null,
      });
      head = version;
    }
    // What isn't wording is the same in every version.
    const kept = Object.entries(patch).flatMap(([k, v]) => {
      const key = keyOf[k as keyof CommentRow];
      return key && !wording.has(k as keyof CommentRow) ? [[key, v ?? null] as const] : [];
    });
    if (kept.length)
      for (const v of this.#db.versions.find({ documentId: row.id }).all())
        this.#db.versions
          .find({ id: v.id })
          .set({ data: { ...v.data, ...Object.fromEntries(kept) } });
    const shown =
      next.status === "shown" || (next.status === "removed" && doc.publishedVersionId !== null);
    this.#db.documents.find({ id: row.id }).set({
      status: shown ? "published" : "draft",
      publishedVersionId: shown ? head : null,
      draftVersionId: shown ? null : head,
      deletedAt: next.status === "removed" ? (next.removedAt ?? now) : null,
      updatedAt: now,
    });
  }

  /** @internal Delete one comment for good, with its history. */
  drop(id: string): void {
    this.#db.versions.find({ documentId: id }).remove();
    this.#db.documents.find({ id, type: commentType }).remove();
  }
}
