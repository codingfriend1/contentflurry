import { randomUUID } from "node:crypto";
import { boolean, type Find, inSql, Query, type Row, text, time } from "@contentflurry/query";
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
const columns = {
  id: text().key(),
  /** The page it's under. */
  documentId: text(),
  parentId: text().optional(),
  memberId: text().optional(),
  /** From an old site, until someone signs in with this address. */
  email: text().optional(),
  /** Someone who runs the site wrote it. */
  principalId: text().optional(),
  staff: boolean(),
  staffRole: text().optional(),
  name: text(),
  body: text(),
  status: text(),
  at: time(),
  editedAt: time().optional(),
  removedAt: time().optional(),
  /** What it answers, until whoever wrote that has been told. */
  tells: text().optional(),
};

type Columns = typeof columns;
export interface CommentRow extends Row<Columns> {
  status: CommentStatus;
  staffRole: "author" | "editor" | "team" | null;
}
type NewComment = Pick<
  CommentRow,
  "id" | "documentId" | "staff" | "name" | "body" | "status" | "at"
> &
  Partial<CommentRow>;

/** What a comment says in its versions, by the names an ordinary type's fields would have. */
const saidAs = {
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
} as const;
type SaidKey = keyof typeof saidAs;
const saidKeys = Object.keys(saidAs) as SaidKey[];
/** Changing these is a new version. */
const wording: readonly SaidKey[] = ["name", "body"];

const saidOf = (row: Partial<CommentRow>, keys = saidKeys): Record<string, unknown> =>
  Object.fromEntries(keys.map((key) => [saidAs[key], row[key] ?? null]));

/** Every comment as a row of its own, whatever its status, read from the version it's at. */
const view = `CREATE TEMP VIEW IF NOT EXISTS comment_rows AS SELECT d.rowid AS rowid, d.id,
  CASE WHEN d.deleted_at IS NOT NULL THEN 'removed'
    WHEN d.published_version_id IS NOT NULL THEN 'shown' ELSE 'waiting' END AS status,
  d.created_at AS at, d.deleted_at AS removed_at,
  ${saidKeys.map((key) => `json_extract(v.data, '$.${saidAs[key]}') AS ${inSql(key)}`).join(",\n  ")}
FROM documents d JOIN versions v ON v.id = COALESCE(d.published_version_id, d.draft_version_id)
WHERE d.type = '${commentType}'`;

export class CommentStore {
  private readonly db: Database;
  private readonly now: () => string;

  constructor(db: Database, now: () => string) {
    this.db = db;
    this.now = now;
  }

  /** Comments to read, asked like any table. To change what's found, use `change` and `remove`. */
  find(where?: Find<Row<Columns>>): Query<Columns, CommentRow> {
    // Made again when it's gone, as after a change that was undone.
    this.db.exec(view);
    const rows = new Query<Columns, CommentRow>(this.db, "comment_rows", columns);
    return where ? rows.find(where) : rows;
  }

  add(row: NewComment): void {
    const version = randomUUID();
    const shown = row.status === "shown";
    const page = this.db.documents.find({ id: row.documentId }).only("locale").first();
    this.db.documents.add({
      id: row.id,
      type: commentType,
      locale: page?.locale ?? "",
      status: shown ? "published" : "draft",
      slug: null,
      audience: "everyone",
      publishedVersionId: shown ? version : null,
      draftVersionId: shown ? null : version,
      // Who wrote it is in what it says. As the documents' author, staff would find answers among
      // what they made, and a member isn't one of the people who make things here.
      createdBy: "system:comments",
      agentId: null,
      createdAt: row.at,
      updatedAt: row.editedAt ?? row.at,
      deletedAt: row.status === "removed" ? (row.removedAt ?? row.at) : null,
      forGroup: null,
    });
    this.saveVersion(row.id, version, saidOf(row), row.at, null);
  }

  /** Add it unless there's one with its id already. Returns whether it was added. */
  addOnce(row: NewComment): boolean {
    if (this.db.documents.find({ id: row.id }).any()) return false;
    this.add(row);
    return true;
  }

  /** Change every comment that matches. Returns how many. */
  change(where: Find<Row<Columns>>, patch: Partial<CommentRow>): number {
    const rows = this.find(where).all();
    for (const row of rows) this.changeOne(row, patch);
    return rows.length;
  }

  /** Delete every comment that matches for good, with its history. Returns how many. */
  remove(where: Find<Row<Columns>>): number {
    const ids = this.find(where)
      .all()
      .map(({ id }) => id);
    this.db.versions.find({ documentId: { $in: ids } }).remove();
    this.db.documents.find({ id: { $in: ids }, type: commentType }).remove();
    return ids.length;
  }

  private changeOne(row: CommentRow, patch: Partial<CommentRow>): void {
    const doc = this.db.documents.find({ id: row.id }).first();
    if (!doc) return;
    const now = this.now();
    const next: CommentRow = { ...row, ...patch };
    let head = doc.publishedVersionId ?? doc.draftVersionId ?? "";
    if (wording.some((key) => next[key] !== row[key])) {
      const version = randomUUID();
      this.saveVersion(row.id, version, saidOf(next), now, head || null);
      head = version;
    }
    // What isn't wording is the same in every version.
    const kept = saidKeys.filter((key) => key in patch && !wording.includes(key));
    if (kept.length)
      for (const v of this.db.versions.find({ documentId: row.id }).all())
        this.db.versions.find({ id: v.id }).set({ data: { ...v.data, ...saidOf(patch, kept) } });
    const shown =
      next.status === "shown" || (next.status === "removed" && doc.publishedVersionId !== null);
    this.db.documents.find({ id: row.id }).set({
      status: shown ? "published" : "draft",
      publishedVersionId: shown ? head : null,
      draftVersionId: shown ? null : head,
      deletedAt: next.status === "removed" ? (next.removedAt ?? now) : null,
      updatedAt: now,
    });
  }

  private saveVersion(
    documentId: string,
    id: string,
    data: Record<string, unknown>,
    createdAt: string,
    parentVersionId: string | null,
  ): void {
    this.db.versions.add({
      id,
      documentId,
      data,
      createdBy: "system:comments",
      createdAt,
      message: null,
      parentVersionId,
      editedAt: null,
    });
  }
}
