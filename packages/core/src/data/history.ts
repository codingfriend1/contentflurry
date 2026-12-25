import { type DraftStore, Drafts } from "@contentflurry/collections";
import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import { sameData, uuidv7 } from "./broker/helpers.ts";
import type { Data, Doc, DocRow, FieldAccess, VersionInfo } from "./broker/types.ts";
import type { BrokerHost } from "./members.ts";

/** What the history needs from the broker. */
export interface HistoryHost extends BrokerHost {
  types: Readonly<Record<string, ContentType>>;
  /** How many versions of each item are kept. */
  keepVersions: number;
  one(type: string): string;
  row(id: string): DocRow;
  /** Refuses an item of a kind that's never published, which keeps no versions. */
  notPlain(id: string, what: string): void;
  fieldsOf(p: Principal, row: DocRow): FieldAccess;
  visible(read: FieldAccess["read"], data: Data): Data;
  withoutRemoved(type: string, data: Data): Data;
  versionData(versionId: string, documentId?: string): Data;
  versionCreatedAt(versionId: string): string;
  /** The names of the fields that differ. */
  changed(type: string, a: Data, b: Data): string[];
  updateDraft(
    p: Principal,
    id: string,
    data: Data,
    options: { baseVersionId: string; message: string },
  ): Doc;
  /** Note what a version links to. */
  insertRefs(documentId: string, versionId: string, data: Data): void;
}

/** The versions of each item: every save, which one is live, and going back to one. */
export class History {
  private readonly host: HistoryHost;

  constructor(host: HistoryHost) {
    this.host = host;
  }

  /** Every version of an item, newest first. */
  find(p: Principal, id: string): VersionInfo[] {
    this.host.notPlain(id, "history");
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "see",
      table: row.type,
      to: `see the history of this ${this.host.one(row.type)}`,
      record: row,
    });
    return this.of(row.type)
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
    this.host.notPlain(id, "versions");
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "write",
      table: row.type,
      to: `restore this ${this.host.one(row.type)}`,
      record: row,
    });
    const head = row.draftVersionId ?? row.publishedVersionId;
    const then = this.host.versionData(versionId, id);
    // Only what differs counts, or a field they can't change would always stop them.
    const changed = this.host.changed(row.type, head ? this.host.versionData(head) : {}, then);
    const data = Object.fromEntries(changed.map((field) => [field, then[field]]));
    return this.host.updateDraft(p, id, data, {
      baseVersionId: head as string,
      message: `Restored version from ${this.host.versionCreatedAt(versionId)}`,
    });
  }

  /** One version's fields, for comparing versions. Needs the same permission as the history. */
  get(p: Principal, id: string, versionId: string): Data {
    this.host.notPlain(id, "versions");
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "see",
      table: row.type,
      to: `see the history of this ${this.host.one(row.type)}`,
      record: row,
    });
    return this.host.visible(
      this.host.fieldsOf(p, row).read,
      this.host.withoutRemoved(row.type, this.host.versionData(versionId, id)),
    );
  }

  /** How many versions of each document are kept. */
  get limit(): number {
    return this.host.keepVersions;
  }

  /**
   * An item's drafts and versions, kept in documents and versions (D-253). Saving the same is the
   * same as the type's fields compare it. Who may do it is checked before.
   */
  of(type: string): Drafts<Data> {
    const { db } = this.host;
    const fields = this.host.types[type]?.fields ?? {};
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
          : was?.publishedVersionId && !was.deletedAt
            ? "archived"
            : "draft";
        db.documents.find({ id }).set({
          publishedVersionId: to.live,
          draftVersionId: to.draft,
          status,
          updatedAt: this.host.now(),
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
        this.host.insertRefs(record, v.id, v.data);
        this.pruneOne(record);
      },
      trash: (id, at) => db.documents.find({ id }).set({ deletedAt: at }),
      rewrite: (id, data) => {
        const record = db.versions.find({ id }).first()?.documentId ?? "";
        db.versions.find({ id }).set({ data });
        db.refs.find({ fromVersionId: id }).remove();
        this.host.insertRefs(record, id, data);
      },
    };
    return new Drafts(store, {
      now: () => this.host.now(),
      newId: uuidv7,
      same: (a, b) => sameData(a, b, fields),
    });
  }

  /**
   * Keep a document's newest `keepVersions` versions. The live version, the draft and a scheduled
   * version are always kept, whatever their age, so pruning never changes what's on the site.
   */
  private pruneOne(documentId: string): void {
    const old = this.host.db.ask<{ id: string }>(
      `SELECT v.id FROM versions v JOIN documents d ON d.id = v.document_id
         WHERE v.document_id = ?
           AND v.id IS NOT d.published_version_id AND v.id IS NOT d.draft_version_id
           AND v.id NOT IN (SELECT version_id FROM schedules WHERE document_id = ?)
           AND v.rowid NOT IN (SELECT rowid FROM versions WHERE document_id = ? ORDER BY rowid DESC LIMIT ?)`,
      documentId,
      documentId,
      documentId,
      this.host.keepVersions,
    );
    const ids = old.map((v) => v.id);
    this.host.db.refs.find({ fromVersionId: { $in: ids } }).remove();
    this.host.db.versions.find({ id: { $in: ids } }).remove();
  }

  /** Apply the version limit to every document, e.g. after it's lowered or on the upgrade that adds it. */
  prune(): number {
    const before = this.host.db.versions.count();
    const ids = this.host.db.documents.all();
    this.host.tx(() => {
      for (const { id } of ids) this.pruneOne(id);
    });
    return before - this.host.db.versions.count();
  }
}
