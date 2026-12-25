import type { Principal } from "../access/principal.ts";
import type { Operation } from "../access/role.ts";
import type { FieldAccess } from "./broker/types.ts";
import type { Database } from "./database.ts";

/** What previews need from the broker. */
export interface PreviewHost {
  db: Database;
  /** Someone with the roles they have now. */
  principal(p: Principal): Principal;
  may(p: Principal, op: Operation, on: { id: string }): boolean;
  /** An item of a kind that's never published, or null. */
  plainItem(id: string): { type: string } | null;
  row(id: string): { type: string };
  fieldAccess(p: Principal, on: { id: string }): FieldAccess;
  /** Whether these are all the fields a page of this type shows. */
  opensAPage(read: FieldAccess["read"], type: string): boolean;
}

/** Links that show a draft as a page, for as long as whoever made one may see it. */
export class Previews {
  private readonly host: PreviewHost;

  constructor(host: PreviewHost) {
    this.host = host;
  }

  /**
   * Whether a preview link made by someone still works: they can open the draft now, and see every
   * field a preview shows. A link carries its maker's access, so it ends when theirs does.
   */
  works(by: string, id: string): boolean {
    const [makerId = "", forId] = by.split("+");
    const maker = this.host.db.principals
      .find({ id: makerId, removedAt: { $exists: false } })
      .first();
    const item = this.host.db.documents.find({ id, deletedAt: { $exists: false } }).any();
    if (!maker || !item) return false;
    const p = this.host.principal({
      id: makerId,
      kind: maker.kind,
      name: "",
      ...(forId ? { for: { id: forId } } : {}),
    });
    return this.host.may(p, "see", { id }) && this.shows(p, id);
  }

  /** Whether `p` can see everything a page shows. Nothing sensitive is ever on one. */
  shows(p: Principal, id: string): boolean {
    const type = this.host.plainItem(id)?.type ?? this.host.row(id).type;
    return this.host.opensAPage(this.host.fieldAccess(p, { id }).read, type);
  }

  /** Who a preview link is made by. One an agent makes for someone stops working when either loses access. */
  maker(p: Principal): string {
    return p.for ? `${p.id}+${p.for.id}` : p.id;
  }
}
