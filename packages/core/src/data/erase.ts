import { CommentStore } from "./comment-store.ts";
import type { Database } from "./database.ts";

/**
 * The database side of erasing a person. Only the broker calls these (invariant 1), inside its own
 * transaction and after checking permissions. Everything works from the person's id, never their
 * name, so an erasure can be repeated after an older backup is restored without keeping the name.
 */

/** The keys for outside tools someone made. */
export function keysMadeBy(db: Database, id: string): string[] {
  const rows = db.apiKeys.find({ madeBy: id }).all();
  return rows.map((r) => r.principalId);
}

/** End keys for good. Their names stay, so the activity log still says what did what. */
export function endKeys(db: Database, ids: readonly string[], now: string): void {
  for (const id of ids) {
    db.apiKeys.find({ principalId: id }).remove();
    db.roleHolders.find({ holder: id }).remove();
    db.schedules.find({ createdBy: id }).remove();
    db.principals.find({ id }).set({ removedAt: now });
  }
}

/** Remove everything that says who someone was, leaving `placeholder` where their name stood. */
export function scrubPerson(db: Database, id: string, placeholder: string, now: string): void {
  db.principals.find({ id }).set({ name: placeholder, publicName: null, email: null });
  db.principals.find({ id, removedAt: { $exists: false } }).set({ removedAt: now });
  db.sessions.find({ personId: id }).remove();
  db.passkeys.find({ personId: id }).remove();
  db.connections.find({ personId: id }).remove();
  endKeys(db, keysMadeBy(db, id), now);
  db.shares.find({ principalId: id }).remove();
  dropViews(db, id);
  // Their answers to comments stay, as the site's.
  new CommentStore(db, () => now).find({ principalId: id }).set({ principalId: null });
  db.roleHolders.find({ holder: id }).remove();
  db.teamMembers.find({ principalId: id }).remove();
  // Used and expired invites hold the name they were made for and have no further purpose.
  db.invites
    .find({ principalId: id }, { usedAt: { $exists: true } }, { expiresAt: { $lt: now } })
    .remove();

  db.auditLog.find({ principalId: id }, { target: id }).set({ ip: null });
  const about = (action: string, summary: string) =>
    db.auditLog.find({ action, target: id }).set({ summary });
  const by = (action: string, summary: string) =>
    db.auditLog.find({ action, principalId: id }).set({ summary });
  about("person.add", `Added ${placeholder}`);
  about("person.join", `${placeholder} accepted an invite`);
  about("person.role", `Changed the role of ${placeholder}`);
  about("person.remove", `Removed ${placeholder}`);
  about("person.signInLink", `Made a sign-in link for ${placeholder}`);
  about("passkey.remove", "Removed a passkey");
  by("passkey.add", "Added a passkey");
  by("signin.link", "Signed in with a one-time link");
  by("content.unschedule", "Scheduled publish cancelled: the draft was changed");
}

/** Delete documents completely: every version, address, schedule and link from them. */
export function purgeDocuments(db: Database, ids: readonly string[]): void {
  for (const id of ids) {
    db.prepare(
      "DELETE FROM redirects WHERE EXISTS (SELECT 1 FROM routes r WHERE r.document_id = ? AND r.locale = redirects.locale AND r.path = redirects.to_path)",
    ).run(id);
    db.routes.find({ documentId: id }).remove();
    db.shares.find({ documentId: id }).remove();
    db.refs.find({ fromDocumentId: id }, { toId: id }).remove();
    new CommentStore(db, () => new Date().toISOString()).find({ documentId: id }).remove();
    db.commentsClosed.find({ documentId: id }).remove();
    db.views.find({ documentId: id }).remove();
    db.popularity.find({ documentId: id }).remove();
    db.events.find({ documentId: id }).remove();
    db.eventMarks.find({ documentId: id }).remove();
    db.mailings.find({ documentId: id }).remove();
    db.imports.find({ localId: id }).remove();
    for (const sql of [
      "DELETE FROM search WHERE doc_id = ?",
      "DELETE FROM webhook_deliveries WHERE json_extract(data, '$.id') = ?",
      "DELETE FROM plugin_jobs WHERE json_extract(data, '$.id') = ?",
    ])
      db.prepare(sql).run(id);
    // Its versions and schedule go with it.
    db.documents.find({ id }).remove();
  }
}

/** Someone is gone: their own views go too, and the ones they shared stay, without them. */
export const dropViews = (db: Database, principalId: string): void => {
  db.savedViews.find({ principalId, shared: false }).remove();
  db.savedViews.find({ principalId }).set({ principalId: "" });
};
