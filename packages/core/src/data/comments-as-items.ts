import { randomUUID } from "node:crypto";
import type { Bare } from "./database.ts";

/**
 * 0.32.0: comments move from their own table into documents and versions, as items of the type
 * `comments` (D-251). Every one is copied, and the counts are checked before the step that does it
 * ends, so a mismatch leaves the database as it was. The old table stays for one version.
 */
export function commentsAsItems(db: Bare): void {
  const rows = db
    .prepare(
      `SELECT c.*, coalesce(d.locale, '') AS locale FROM comments c
         LEFT JOIN documents d ON d.id = c.document_id`,
    )
    .all() as {
    id: string;
    document_id: string;
    parent_id: string | null;
    member_id: string | null;
    email: string | null;
    principal_id: string | null;
    staff: number;
    staff_role: string | null;
    name: string;
    body: string;
    status: "waiting" | "shown" | "removed";
    at: string;
    edited_at: string | null;
    removed_at: string | null;
    tells: string | null;
    locale: string;
  }[];
  const document = db.prepare(
    `INSERT INTO documents (id, type, locale, status, slug, audience, published_version_id, draft_version_id,
       created_by, agent_id, created_at, updated_at, deleted_at, for_group)
     VALUES (?, 'comments', ?, ?, NULL, 'everyone', ?, ?, 'system:comments', NULL, ?, ?, ?, NULL)`,
  );
  const version = db.prepare(
    `INSERT INTO versions (id, document_id, data, created_by, created_at, message, parent_version_id, edited_at)
     VALUES (?, ?, ?, 'system:comments', ?, NULL, NULL, NULL)`,
  );
  for (const r of rows) {
    const v = randomUUID();
    // A removed comment can't be told apart from one that waited, so it comes back as one that shows.
    const shown = r.status !== "waiting";
    document.run(
      r.id,
      r.locale,
      shown ? "published" : "draft",
      shown ? v : null,
      shown ? null : v,
      r.at,
      r.edited_at ?? r.at,
      r.status === "removed" ? (r.removed_at ?? r.at) : null,
    );
    version.run(
      v,
      r.id,
      JSON.stringify({
        on: r.document_id,
        replyTo: r.parent_id,
        member: r.member_id,
        email: r.email,
        principal: r.principal_id,
        staff: r.staff === 1,
        role: r.staff_role,
        name: r.name,
        text: r.body,
        tells: r.tells,
        editedAt: r.edited_at,
      }),
      r.at,
    );
  }
  const { n } = db.prepare("SELECT count(*) AS n FROM documents WHERE type = 'comments'").get() as {
    n: number;
  };
  if (n !== rows.length)
    throw new Error(`Copied ${n} of ${rows.length} comments. Nothing was changed.`);
}
