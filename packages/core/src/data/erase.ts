import type { DatabaseSync } from "./database.ts";

/**
 * The database side of erasing a person. Only the broker calls these (invariant 1), inside its own
 * transaction and after checking permissions. Everything works from the person's id, never their
 * name, so an erasure can be repeated after an older backup is restored without keeping the name.
 */

/** The keys for outside tools someone made. */
export function keysMadeBy(db: DatabaseSync, id: string): string[] {
  const rows = db.prepare("SELECT principal_id FROM api_keys WHERE made_by = ?").all(id) as {
    principal_id: string;
  }[];
  return rows.map((r) => r.principal_id);
}

/** End keys for good. Their names stay, so the activity log still says what did what. */
export function endKeys(db: DatabaseSync, ids: readonly string[], now: string): void {
  for (const id of ids) {
    db.prepare("DELETE FROM api_keys WHERE principal_id = ?").run(id);
    db.prepare("DELETE FROM role_holders WHERE holder = ?").run(id);
    db.prepare("DELETE FROM schedules WHERE created_by = ?").run(id);
    db.prepare("UPDATE principals SET grants = '[]', removed_at = ? WHERE id = ?").run(now, id);
  }
}

/** Remove everything that says who someone was, leaving `placeholder` where their name stood. */
export function scrubPerson(db: DatabaseSync, id: string, placeholder: string, now: string): void {
  db.prepare(
    "UPDATE principals SET name = ?, public_name = NULL, grants = '[]', removed_at = COALESCE(removed_at, ?) WHERE id = ?",
  ).run(placeholder, now, id);
  db.prepare("DELETE FROM sessions WHERE principal_id = ?").run(id);
  db.prepare("DELETE FROM passkeys WHERE principal_id = ?").run(id);
  endKeys(db, keysMadeBy(db, id), now);
  db.prepare("DELETE FROM shares WHERE principal_id = ?").run(id);
  dropViews(db, id);
  // Their answers to comments stay, as the site's.
  db.prepare("UPDATE comments SET principal_id = NULL, name = '' WHERE principal_id = ?").run(id);
  db.prepare("DELETE FROM role_holders WHERE holder = ?").run(id);
  db.prepare("DELETE FROM group_members WHERE principal_id = ?").run(id);
  // Used and expired invites hold the name they were made for and have no further purpose.
  db.prepare(
    "DELETE FROM invites WHERE principal_id = ? OR used_at IS NOT NULL OR expires_at < ?",
  ).run(id, now);

  db.prepare("UPDATE audit_log SET ip = NULL WHERE principal_id = ? OR target = ?").run(id, id);
  const about = (action: string, summary: string) =>
    db
      .prepare("UPDATE audit_log SET summary = ? WHERE action = ? AND target = ?")
      .run(summary, action, id);
  const by = (action: string, summary: string) =>
    db
      .prepare("UPDATE audit_log SET summary = ? WHERE action = ? AND principal_id = ?")
      .run(summary, action, id);
  about("person.join", `${placeholder} accepted an invite`);
  about("person.role", `Changed the role of ${placeholder}`);
  about("person.remove", `Removed ${placeholder}`);
  about("person.signInLink", `Made a sign-in link for ${placeholder}`);
  about("passkey.remove", "Removed a passkey");
  by("passkey.add", "Added a passkey");
  by("signin.link", "Signed in with a one-time link");
  by("content.unschedule", "Scheduled publish cancelled: the draft was changed");
  // Invites used to be logged under the invited name. Keep only those of people still here.
  db.prepare(
    `UPDATE audit_log SET target = '', summary = 'Invited someone'
     WHERE action = 'person.invite' AND target != '' AND target NOT IN (SELECT name FROM principals)`,
  ).run();
}

/** Delete documents completely: every version, address, schedule and link from them. */
export function purgeDocuments(db: DatabaseSync, ids: readonly string[]): void {
  for (const id of ids) {
    db.prepare(
      "DELETE FROM redirects WHERE EXISTS (SELECT 1 FROM routes r WHERE r.document_id = ? AND r.locale = redirects.locale AND r.path = redirects.to_path)",
    ).run(id);
    for (const sql of [
      "DELETE FROM routes WHERE document_id = ?",
      "DELETE FROM schedules WHERE document_id = ?",
      "DELETE FROM shares WHERE document_id = ?",
      "DELETE FROM refs WHERE from_document_id = ?",
      "DELETE FROM refs WHERE to_id = ?",
      "DELETE FROM search WHERE doc_id = ?",
      "DELETE FROM comments WHERE document_id = ?",
      "DELETE FROM comments_closed WHERE document_id = ?",
      "DELETE FROM webhook_deliveries WHERE json_extract(data, '$.id') = ?",
      "DELETE FROM plugin_jobs WHERE json_extract(data, '$.id') = ?",
      "DELETE FROM imports WHERE local_id = ?",
      "DELETE FROM versions WHERE document_id = ?",
      "DELETE FROM documents WHERE id = ?",
    ])
      db.prepare(sql).run(id);
  }
}

/** Someone is gone: their own views go too, and the ones they shared stay, without them. */
export const dropViews = (db: DatabaseSync, principalId: string): void => {
  db.prepare("DELETE FROM saved_views WHERE principal_id = ? AND shared = 0").run(principalId);
  db.prepare("UPDATE saved_views SET principal_id = '' WHERE principal_id = ?").run(principalId);
};
