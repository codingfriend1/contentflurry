import type { Drafts } from "@contentflurry/collections";
import { freeSlug } from "@contentflurry/collections";
import type { Records } from "@contentflurry/query";
import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import type { Operation } from "../access/role.ts";
import { textOf } from "../content/search.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { trashCutoff, trashDays, trashJob } from "./broker/helpers.ts";
import type { Data, DocRow, TrashedItem } from "./broker/types.ts";
import { purgeDocuments } from "./erase.ts";
import type { BrokerHost } from "./members.ts";
import { slugTaken } from "./paths.ts";
import type { PlainKinds } from "./plain-kinds.ts";

/** What the trash needs from the broker. */
export interface TrashHost extends BrokerHost {
  types: Readonly<Record<string, ContentType>>;
  typeDef(type: string): ContentType;
  titleOf(type: string): string;
  one(type: string): string;
  /** The kinds that are never published, which keep a trash of their own. */
  plain: PlainKinds;
  plainTypeOf(id: string): string | null;
  drafts(type: string): Drafts<Data>;
  asKind(p: Principal, type: string, stage: "trash"): Records<Record<string, unknown>>;
  holds(p: Principal, op: Operation, type: string, row: DocRow): boolean;
  /** What `ask` finds, or nothing when they may open none of it. */
  unlessRefused<T>(ask: () => T[]): T[];
  row(id: string): DocRow;
  versionData(id: string): Data;
  versionEditedAt(id: string): string;
  whereUsed(id: string): string[];
  livePath(id: string): string | null;
  /** Make a change after which deleted text can't be read back. */
  erase(run: () => void): void;
  notifyContent(event: "content.trashed", row: DocRow, path: string | null): void;
  emit(type: string, id: string): void;
  /** Delete the images that have been in the trash long enough. Returns how many went. */
  pruneImages(): number;
}

/** What people deleted, kept for `trashDays` so they can take it back. */
export class Trash {
  private readonly host: TrashHost;

  constructor(host: TrashHost) {
    this.host = host;
  }

  /** What's in the trash that `p` could have put there, last deleted first. */
  find(p: Principal): TrashedItem[] {
    return Object.keys(this.host.types)
      .flatMap((type): TrashedItem[] => {
        if (this.host.plain.has(type))
          return this.host.plain.trashed(p, type).map((item) => ({
            id: item.id,
            type,
            title: textOf(item.data[this.host.titleOf(type)] ?? item.data.name),
            wasLive: false,
            deletedAt: item.deletedAt,
            goesAt: new Date(Date.parse(item.deletedAt) + trashDays * 86_400_000).toISOString(),
          }));
        const title = this.host.titleOf(type);
        return this.host
          .unlessRefused(() => this.host.asKind(p, type, "trash").find())
          .filter((item) => this.host.holds(p, "delete", type, { ...item, type } as DocRow))
          .map((item) => {
            const deletedAt = String(item.deletedAt);
            return {
              id: String(item.id),
              type,
              title: textOf(item[title] ?? item.name),
              wasLive: item.published === true,
              deletedAt,
              goesAt: new Date(Date.parse(deletedAt) + trashDays * 86_400_000).toISOString(),
            };
          });
      })
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || b.id.localeCompare(a.id));
  }

  /** Move an item to the trash. A live one is no longer on the site. */
  put(p: Principal, id: string): void {
    const plain = this.host.plainTypeOf(id);
    if (plain) {
      this.host.plain.trash(p, plain, id);
      return;
    }
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "delete",
      table: row.type,
      to: `move this ${this.host.one(row.type)} to the trash`,
      record: row,
    });
    const users = this.host.whereUsed(id);
    if (users.length) throw new ContentFlurryError("CF-DOC006", { count: users.length });
    const path = this.host.livePath(id);
    this.host.change(() => {
      this.host.db.routes.find({ documentId: id }).remove();
      this.host.db.schedules.find({ documentId: id }).remove();
      this.host.drafts(row.type).trash(id);
      this.host.audit(p, "content.trash", id, `Moved ${this.host.one(row.type)} to the trash`);
      this.host.notifyContent("content.trashed", row, path);
    });
    if (row.publishedVersionId) this.host.emit(row.type, id);
  }

  /**
   * Take something out of the trash. It comes back as a draft, even if it was live: putting a page
   * in front of visitors is always its own step. If its address was taken meanwhile, it gets the next free one.
   */
  takeOut(p: Principal, id: string): { type: string; slug: string | null; moved: boolean } {
    const plain = this.host.plainTypeOf(id);
    if (plain) return { ...this.host.plain.untrash(p, plain, id), moved: false };
    const row = this.rowIn(p, id, "bring back");
    const def = this.host.typeDef(row.type);
    if (
      def.single === true &&
      this.host.db.documents
        .find({ type: row.type, locale: row.locale, deletedAt: { $exists: false } })
        .any()
    )
      throw new ContentFlurryError("CF-DOC011", { type: row.type });
    const head = (row.draftVersionId ?? row.publishedVersionId) as string;
    const { type, locale } = row;
    const at = { type, locale, route: def.route, id };
    const slug = row.slug && freeSlug(row.slug, (one) => slugTaken(this.host.db, at, one));
    const moved = slug !== row.slug;
    this.host.change(() => {
      // A new address is a change of what it says, so it's a version of its own.
      const changed = moved
        ? {
            data: { ...this.host.versionData(head), slug },
            by: p.id,
            message: "Brought back with a new address",
          }
        : undefined;
      // Its free address first, so it doesn't meet the one that took its old address.
      this.host.db.documents.find({ id }).set({ slug });
      const versionId = this.host.drafts(type).untrash(id, changed);
      if (moved)
        this.host.db.versions
          .find({ id: versionId })
          .set({ editedAt: this.host.versionEditedAt(head) });
      this.host.audit(p, "content.untrash", id, `Took ${this.host.one(row.type)} out of the trash`);
    });
    return { type: row.type, slug, moved };
  }

  /**
   * Delete something in the trash for good: every version of it. Only people can, and it asks for a
   * passkey, because it can't be taken back.
   */
  purge(p: Principal, ids: readonly string[]): void {
    const plain = new Map<string, string[]>();
    const docs: string[] = [];
    for (const id of ids) {
      const type = this.host.plainTypeOf(id);
      if (type) plain.set(type, [...(plain.get(type) ?? []), id]);
      else docs.push(id);
    }
    const rows = docs.map((id) => this.rowIn(p, id, "delete forever"));
    if (!ids.length) return;
    this.host.able(p, "trash.purge", { count: ids.length });
    for (const [type, some] of plain) this.host.plain.purge(p, type, some);
    if (rows.length) this.purgeRows(p, rows);
  }

  private purgeRows(p: Principal, rows: readonly DocRow[]): void {
    this.host.erase(() => {
      purgeDocuments(
        this.host.db,
        rows.map((row) => row.id),
      );
      for (const row of rows)
        this.host.audit(
          p,
          "content.purge",
          row.id,
          `Deleted ${this.host.one(row.type)} from the trash forever`,
        );
    });
  }

  /** Delete what has been in the trash for `trashDays`. Returns how many went. */
  prune(): number {
    // Removed comments go on their own (`comments.prune`).
    const rows = this.host.db.documents
      .find({ deletedAt: { $lt: trashCutoff(this.host.now()) }, type: { $ne: "comments" } })
      .all();
    if (rows.length) this.purgeRows(trashJob, rows);
    const plain = this.host.plain.prune(trashCutoff(this.host.now()));
    return rows.length + plain + this.host.pruneImages();
  }

  /** Something in the trash, when `p` may delete that. */
  private rowIn(p: Principal, id: string, action: string): DocRow {
    const row = this.host.db.documents
      .find({ id, type: { $ne: "comments" }, deletedAt: { $exists: true } })
      .first();
    if (!row) throw new ContentFlurryError("CF-DOC010");
    this.host.allow(p, {
      can: "delete",
      table: row.type,
      to: `${action} this ${this.host.one(row.type)}`,
      record: row,
    });
    return row;
  }
}
