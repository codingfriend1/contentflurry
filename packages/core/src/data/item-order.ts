import type { Principal } from "../access/principal.ts";
import type { DataPermission, Operation } from "../access/role.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { siteOrder } from "./broker/helpers.ts";
import type { Doc, FindOptions } from "./broker/types.ts";
import type { BrokerHost } from "./members.ts";

/** What the order of items needs from the broker. */
export interface OrderHost extends BrokerHost {
  find(p: Principal, type: string, options: FindOptions): Doc[];
  may(p: Principal, op: Operation, type: string): boolean;
  permissionsAbout(p: Principal, op: Operation, type: string): DataPermission[];
  /** Refuses a type the site doesn't have. */
  typeDef(type: string): unknown;
  one(type: string): string;
  plural(type: string): string;
  emitTags(tags: string[]): void;
}

/** The most items one list can be put in order with. */
const mostInOrder = 10_000;

/** The order someone put all of a type in by hand: one for each type, kept as each item's place. */
export class ItemOrder {
  private readonly host: OrderHost;

  constructor(host: OrderHost) {
    this.host = host;
  }

  /** The order someone put all of a type in by hand, as `sort: { order: 1 }` follows. Only ids `p` may see. */
  get(p: Principal, type: string): string[] {
    this.host.typeDef(type);
    const ids = this.placed(type);
    // Only what they may see: what's live, or drafts too for someone who works on them.
    const drafts = this.host.may(p, "see", type);
    const seen = new Set<string>();
    for (let n = 0; n < ids.length; n += 500) {
      const part = ids.slice(n, n + 500);
      const found = this.host.find(p, type, {
        query: { id: { $in: part } },
        drafts,
        fields: [],
        limit: 500,
      });
      for (const doc of found) seen.add(doc.id);
    }
    return ids.filter((id) => seen.has(id));
  }

  /**
   * Put all of a type in this order, which themes follow with `sort: { order: 1 }`. It's live at once.
   * What isn't in `ids` comes after, as if it had no place, and an empty list goes by date again. It's
   * for whoever may change the `order` field of any of that type (D-197).
   */
  set(p: Principal, type: string, ids: readonly string[]): void {
    this.host.typeDef(type);
    const to = `put all ${this.host.plural(type)} in order`;
    this.host.allow(p, { can: "write", table: type, to });
    if (!this.may(p, type))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: to,
        permission: `write the order of any ${this.host.one(type)}`,
      });
    const wrong = (reason: string) => new ContentFlurryError("CF-DOC018", { reason });
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
      throw wrong("give a list of ids");
    if (new Set(ids).size !== ids.length) throw wrong("an id is in the list twice");
    if (ids.length > mostInOrder) throw wrong(`a list can have at most ${mostInOrder}`);
    const known = new Set(
      this.host.db.documents
        .find({ id: { $in: [...ids] }, type })
        .only("id")
        .all()
        .map((d) => d.id),
    );
    const other = ids.find((id) => !known.has(id));
    if (other) throw wrong(`${other} isn't one of the ${this.host.plural(type)}`);
    // What was placed that they can't see, or that's in the trash, keeps its place, unless they go by date.
    const before = this.placed(type);
    const seen = new Set(ids.length ? this.get(p, type) : []);
    const placed = [...ids];
    if (ids.length)
      for (const [at, item] of before.entries())
        if (!seen.has(item) && !placed.includes(item))
          placed.splice(Math.min(at, placed.length), 0, item);
    this.host.change(() => {
      this.host.db.documents.find({ type, place: { $exists: true } }).set({ place: null });
      for (const [place, id] of placed.entries())
        this.host.db.documents.find({ id, type }).set({ place });
      this.host.audit(p, "content.order", type, `Put the ${this.host.plural(type)} in order`);
    });
    this.host.emitTags([`type:${type}`]);
  }

  /** Whether `p` may change the `order` field of any item of a type, which is what putting them in order is. */
  may(p: Principal, type: string): boolean {
    if (p.kind === "system") return true;
    return (
      this.host.may(p, "write", type) &&
      this.host
        .permissionsAbout(p, "write", type)
        .some(
          (s) =>
            s.whose === "any" &&
            s.if === true &&
            (s.fields?.includes("all") || s.fields?.includes(siteOrder)),
        )
    );
  }

  /** The ids of a type that have a place, in order, whoever may see them. */
  private placed(type: string): string[] {
    return this.host.db.documents
      .find({ type, place: { $exists: true } })
      .oldest("place")
      .only("id")
      .all()
      .map((d) => d.id);
  }
}
