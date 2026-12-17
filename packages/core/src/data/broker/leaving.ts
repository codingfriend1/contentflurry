import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { purgeDocuments, scrubPerson } from "../erase.ts";
import { ImageChanges } from "./image-changes.ts";
import type { EraseChoice, PersonExport, PersonWork } from "./types.ts";

/** A person's own data: a copy to keep, and erasing them (D-062). */
export abstract class Leaving extends ImageChanges {
  /** Anyone can see their own; only someone who manages people can see another person's. Never an agent. */
  private personRow(p: Principal, id: string, action: string) {
    this.allow(p, {
      ...(p.id === id
        ? ({ can: "anyone" } as const)
        : ({ can: "write", table: "people" } as const)),
      to: action,
      person: true,
    });
    const row = this.db.ask<{
      id: string;
      name: string;
      createdAt: string;
      removedAt: string | null;
      endsAt: string | null;
      pausedAt: string | null;
    }>(
      `SELECT id, name, created_at, removed_at, ends_at, paused_at FROM principals WHERE id = ? AND kind = 'user'
         AND id NOT IN (SELECT principal_id FROM erasures)`,
      id,
    )[0];
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "person", id });
    return { ...row, roles: this.rolesOf(id) };
  }

  /** Everything the site holds about a person, and nothing about anyone else. */
  exportPerson(p: Principal, id: string): PersonExport {
    const row = this.personRow(p, id, "download someone's data");
    if (id !== p.id)
      this.allow(p, { can: "see", table: "people", to: "download someone's data", confirm: true });
    const all = <T>(sql: string, ...args: string[]) => this.db.ask<T>(sql, ...args);
    const activity = all<{
      at: string;
      principalId: string;
      action: string;
      target: string;
      summary: string;
      ip: string | null;
    }>(
      "SELECT at, principal_id, action, target, summary, ip FROM audit_log WHERE principal_id = ? OR for_id = ? OR target = ? ORDER BY at",
      id,
      id,
      id,
    );
    const documents = all<{
      id: string;
      type: string;
      status: string;
      createdAt: string;
      updatedAt: string;
      head: string;
    }>(
      `SELECT id, type, status, created_at, updated_at, COALESCE(draft_version_id, published_version_id) AS head
       FROM documents WHERE created_by = ? ORDER BY created_at`,
      id,
    );
    const data: PersonExport = {
      exportedAt: this.now(),
      account: {
        id: row.id,
        name: row.name,
        publicName: this.publicName(id),
        signInEmail: this.db.principals.find({ id }).first()?.email ?? null,
        roles: this.rolesHeldBy(id).map((r) => this.roleLabel(r)),
        groups: this.groupsOf(id).map((g) => g.name),
        createdAt: row.createdAt,
        removedAt: row.removedAt,
        endsAt: row.endsAt,
        pausedAt: row.pausedAt,
      },
      passkeys: all<{ name: string; createdAt: string; lastUsedAt: string | null }>(
        "SELECT name, created_at, last_used_at FROM passkeys WHERE person_id = ? ORDER BY created_at",
        id,
      ).map((k) => ({ name: k.name, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })),
      keys: all<{
        name: string;
        createdAt: string;
        expiresAt: string;
        lastUsedAt: string | null;
      }>(
        "SELECT p.name, k.created_at, k.expires_at, k.last_used_at FROM api_keys k JOIN principals p ON p.id = k.principal_id WHERE k.made_by = ? ORDER BY k.created_at",
        id,
      ).map((k) => ({
        name: k.name,
        createdAt: k.createdAt,
        expiresAt: k.expiresAt,
        lastUsedAt: k.lastUsedAt,
      })),
      webhooks: all<{ name: string; url: string; createdAt: string }>(
        "SELECT name, url, created_at FROM webhooks WHERE made_by = ? ORDER BY created_at",
        id,
      ).map((w) => ({ name: w.name, url: w.url, createdAt: w.createdAt })),
      sessions: all<{
        device: string;
        createdAt: string;
        lastSeenAt: string;
        expiresAt: string;
      }>(
        "SELECT device, created_at, last_seen_at, expires_at FROM sessions WHERE person_id = ? ORDER BY created_at",
        id,
      ).map((s) => ({
        device: s.device,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        expiresAt: s.expiresAt,
      })),
      activity: activity.map((e) => ({
        at: e.at,
        action: e.action,
        // What they did to another person's account is about that person too, so it isn't spelled out.
        summary:
          e.action.startsWith("person.") && e.target !== id
            ? "Managed another person's account"
            : e.summary,
        address: e.principalId === id ? e.ip : null,
      })),
      documents: documents.map((d) => ({
        id: d.id,
        type: d.type,
        status: d.status,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        // A download is no way around the fields their role hides.
        data: this.visible(
          this.fieldsOf(p, { id: d.id, type: d.type, createdBy: id }).read,
          this.versionData(d.head),
        ),
      })),
      edits: all<{ documentId: string; createdAt: string }>(
        `SELECT v.document_id, v.created_at FROM versions v JOIN documents d ON d.id = v.document_id
         WHERE v.created_by = ? AND d.created_by != ? ORDER BY v.created_at`,
        id,
        id,
      ).map((v) => ({ documentId: v.documentId, at: v.createdAt })),
      images: all<{ id: string; filename: string; alt: string; createdAt: string }>(
        "SELECT id, filename, alt, created_at FROM media WHERE created_by = ? ORDER BY created_at",
        id,
      ).map((m) => ({ id: m.id, filename: m.filename, alt: m.alt, createdAt: m.createdAt })),
      sharedWithThem: all<{ documentId: string; createdAt: string }>(
        "SELECT document_id, created_at FROM shares WHERE principal_id = ? ORDER BY created_at",
        id,
      ).map((r) => ({ documentId: r.documentId, at: r.createdAt })),
      savedViews: all<{ type: string; name: string; query: string; shared: number }>(
        "SELECT type, name, query, shared FROM saved_views WHERE principal_id = ? ORDER BY id",
        id,
      ).map((v) => ({ list: v.type, name: v.name, query: v.query, shared: v.shared === 1 })),
    };
    this.audit(
      p,
      "person.export",
      id,
      p.id === id ? "Downloaded their own data" : "Downloaded a person's data",
    );
    return data;
  }

  /** People who were removed but not yet erased. */
  formerPeople(p: Principal): { id: string; name: string; removedAt: string }[] {
    this.allow(p, { can: "see", table: "people", to: "see who was removed" });
    const rows = this.db.ask<{
      id: string;
      name: string;
      removedAt: string;
    }>(`SELECT id, name, removed_at FROM principals WHERE kind = 'user' AND removed_at IS NOT NULL
         AND id NOT IN (SELECT principal_id FROM erasures) ORDER BY removed_at DESC`);
    return rows.map((r) => ({ id: r.id, name: r.name, removedAt: r.removedAt }));
  }

  /** What a person made here, for choosing what happens to it. */
  personWork(p: Principal, id: string): PersonWork {
    this.allow(p, { can: "see", table: "people", to: "see a person's work" });
    this.personRow(p, id, "see a person's work");
    const rows = this.db.ask<{
      id: string;
      type: string;
      pub: string | null;
      deletedAt: string | null;
      head: string;
    }>(
      `SELECT id, type, published_version_id AS pub, deleted_at, COALESCE(draft_version_id, published_version_id) AS head
         FROM documents WHERE created_by = ? ORDER BY updated_at DESC`,
      id,
    );
    const images = this.db.media.find({ createdBy: id }).count();
    return {
      documents: rows.map((r) => {
        const data = this.versionData(r.head);
        return {
          id: r.id,
          type: r.type,
          title: String(data[this.types[r.type]?.title ?? "title"] ?? data.name ?? r.type),
          live: Boolean(r.pub) && !r.deletedAt,
          trashed: Boolean(r.deletedAt),
        };
      }),
      images,
    };
  }

  /**
   * Erase a person: their name, sign-ins, passkeys and addresses go, and a placeholder stands where
   * their name was. `deleteDocuments` are the items of theirs to delete for good, with the images
   * they uploaded that nothing left uses; everything else stays under the placeholder (D-064).
   * Can't be undone, so AI agents never can, whatever their roles say.
   */
  erasePerson(
    p: Principal,
    id: string,
    input: { choice: EraseChoice; deleteDocuments?: readonly string[] },
  ): { placeholder: string; documents: number; images: number } {
    this.allow(p, { can: "write", table: "people", to: "erase a person's data", confirm: true });
    const row = this.personRow(p, id, "erase a person's data");
    this.guardOwner(p, row, row.name);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH005", { name: row.name, reason });
    if (id === p.id || row.roles.includes("owner"))
      throw stop("the owner's account, or your own, can't be erased here");
    if (!["asked", "agreed", "rights"].includes(input.choice))
      throw stop("say what happens to their work first");
    const ids = [...new Set(input.choice === "asked" ? (input.deleteDocuments ?? []) : [])];
    const docs = ids.map((docId) => {
      const d = this.db.documents.find({ id: docId }).first();
      if (!d || d.createdBy !== id) throw stop("one of the chosen items isn't theirs");
      return d;
    });
    // Deleting something another page still links to would break that page, so it's the owner's to fix.
    const gone = new Set(ids);
    const users = new Set(
      ids.flatMap((docId) => this.whereUsed(docId)).filter((u) => !gone.has(u)),
    );
    if (users.size)
      throw stop(
        `${users.size} other ${users.size === 1 ? "item still links" : "items still link"} to work you chose to delete`,
      );

    const at = this.now();
    let placeholder = "";
    let images: string[] = [];
    // Freed pages are overwritten, so deleted text can't be read back out of the database file.
    this.db.exec("PRAGMA secure_delete = ON");
    try {
      this.change(() => {
        const n = this.db.erasures.count();
        placeholder = `Former member ${n + 1}`;
        purgeDocuments(this.db, ids);
        if (input.choice === "asked") images = this.unusedImagesOf(id);
        for (const m of images) this.db.media.find({ id: m }).remove();
        this.activitySeal.rewrite(() => scrubPerson(this.db, id, placeholder, at));
        this.db.erasures.add({ principalId: id, placeholder, at, documents: ids, media: images });
        const why = {
          asked: `their work was deleted at their request (${ids.length} items, ${images.length} images)`,
          agreed: "their work stays, with their agreement",
          rights: "their work stays, because the site holds the rights to it",
        }[input.choice];
        this.audit(p, "person.erase", id, `Erased ${placeholder}: ${why}`);
      });
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.db.exec("PRAGMA secure_delete = OFF");
    }
    this.removeImageFiles(images);
    for (const d of docs) this.emit(d.type, d.id);
    return { placeholder, documents: ids.length, images: images.length };
  }

  /** A restored backup can be older than an erasure, so every erasure is applied again. */
  protected repeatErasures(): void {
    const rows = this.db.erasures.all();
    for (const r of rows) {
      const images = r.media;
      this.tx(() => {
        purgeDocuments(this.db, r.documents);
        for (const m of images) this.db.media.find({ id: m }).remove();
        this.activitySeal.rewrite(() =>
          scrubPerson(this.db, r.principalId, r.placeholder, this.now()),
        );
      });
      this.removeImageFiles(images);
    }
  }
}
