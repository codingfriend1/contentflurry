import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import type { Operation, Permission } from "../access/role.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Audience, Doc, DocRow, Origin } from "./broker/types.ts";
import { isGroupName } from "./groups.ts";
import type { BrokerHost } from "./members.ts";

/** An item, as far as sharing it goes. */
type Item = Origin & { type: string };

/** What sharing needs from the broker. */
export interface SharingHost extends BrokerHost {
  row(id: string): DocRow;
  /** An item of a kind that's never published, or null. */
  plainItem(id: string): Item | null;
  typeDef(type: string): ContentType;
  one(type: string): string;
  mayShare(p: Principal, item: Item): boolean;
  /** Someone with the roles they have now. */
  principal(p: Principal): Principal;
  permissionsFor(
    p: Principal,
    op: Operation,
    item: Item,
    as: { sharedWith: readonly string[] },
  ): readonly Permission[];
  /** Someone who works here, or an error. */
  worker(id: string): { id: string };
  /** The item with its newest version, as `p` may see it. */
  head(p: Principal, id: string): Doc;
  livePath(id: string): string | null;
  notifyContent(
    event: "content.published" | "content.unpublished",
    row: DocRow,
    path: string | null,
  ): void;
  /** Search what links to it again, since pages open to everyone aren't found by one that isn't. */
  renameLinked(id: string): void;
  emit(type: string, id: string): void;
}

/** Who can open an item besides what their role gives: who it's shared with, its audience, and whose it is. */
export class Sharing {
  private readonly host: SharingHost;

  constructor(host: SharingHost) {
    this.host = host;
  }

  /**
   * Who an item can be shared with, and whether it is. Someone can be given an item when their role
   * opens what's shared with them; `can` lists what that lets them do. Anyone it's already
   * shared with is listed even if their role no longer allows it, so it can be undone. Give a type
   * for an item that isn't saved yet. `null` when `p` can't share it.
   */
  find(
    p: Principal,
    on: string | { id: string },
  ): { id: string; name: string; shared: boolean; can: string[] }[] | null {
    const id = typeof on === "string" ? "" : on.id;
    const row =
      typeof on === "string"
        ? { type: on, createdBy: p.id }
        : (this.host.plainItem(id) ?? this.host.row(id));
    if (!this.host.mayShare(p, row)) return null;
    const shared = new Set(
      this.host.db.shares
        .find({ documentId: id })
        .all()
        .map((r) => r.principalId),
    );
    const people = this.host.db.principals
      .find({ kind: "user", removedAt: { $exists: false }, id: { $ne: row.createdBy } })
      .oldest("name")
      .only("id", "name")
      .all();
    return people
      .map((person) => {
        const them = this.host.principal({ id: person.id, kind: "user", name: person.name });
        const verbs = (["see", "write", "publish", "delete"] as const).filter((verb) => {
          const now = this.host.permissionsFor(them, verb, row, { sharedWith: [] });
          const then = this.host.permissionsFor(them, verb, row, { sharedWith: [person.id] });
          return !now.length && then.length;
        });
        return { ...person, shared: shared.has(person.id), can: verbs };
      })
      .filter((person) => person.shared || person.can.length);
  }

  /** Share an item with exactly these people. Their roles decide what they can do with it. */
  set(p: Principal, id: string, people: readonly string[]): void {
    const row = this.host.row(id);
    const options = this.find(p, { id });
    if (!options)
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: `share this ${this.host.one(row.type)}`,
        permission: `share ${this.host.one(row.type)}`,
      });
    const wanted = new Set(people);
    this.host.change(() => {
      let changed = false;
      for (const person of options) {
        if (wanted.has(person.id) === person.shared) continue;
        changed = true;
        if (person.shared)
          this.host.db.shares.find({ documentId: id, principalId: person.id }).remove();
        else
          this.host.db.shares.add({
            documentId: id,
            principalId: person.id,
            createdBy: p.id,
            createdAt: this.host.now(),
          });
      }
      if (!changed) return;
      // By count, not name: the activity log outlives the people in it.
      const n = options.filter((o) => wanted.has(o.id)).length;
      this.host.audit(
        p,
        "content.share",
        id,
        n
          ? `Shared this ${this.host.one(row.type)} with ${n} ${n === 1 ? "person" : "people"}`
          : `Stopped sharing this ${this.host.one(row.type)}`,
      );
    });
  }

  /**
   * Choose who can open a page: everyone, only members or only the team. It counts at once, and isn't part of a
   * version, so neither an old version nor a waiting draft can change it. Only people decide this:
   * an agent, a key or a plugin could otherwise put a private page in front of everyone.
   */
  setAudience(p: Principal, id: string, audience: Audience, group: string | null = null): Doc {
    if (group !== null && audience !== "members")
      throw new ContentFlurryError("CF-MEM009", {
        reason: "only a page for members can be kept for a group",
      });
    if (group !== null && !isGroupName(group))
      throw new ContentFlurryError("CF-MEM009", {
        reason: "a group is named like supporters or donations:supporters",
      });
    const row = this.host.row(id);
    const live = row.publishedVersionId !== null;
    this.host.allow(p, {
      can: live ? "publish" : "write",
      table: row.type,
      to: `choose who can open this ${this.host.one(row.type)}`,
      record: row,
    });
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-MEM009", {
        reason: "only people can choose who can open a page",
      });
    if (!this.host.typeDef(row.type).route)
      throw new ContentFlurryError("CF-MEM009", {
        reason: `a ${this.host.one(row.type)} has no page of its own to open`,
      });
    if (row.audience === audience && (row.forGroup ?? null) === group) return this.host.head(p, id);
    const path = this.host.livePath(id);
    const changed = { ...row, audience, forGroup: group };
    this.host.change(() => {
      // Told before and after, so for outside tools it leaves the site or appears on it.
      if (live) this.host.notifyContent("content.unpublished", row, path);
      this.host.db.documents
        .find({ id })
        .set({ audience, forGroup: group, updatedAt: this.host.now() });
      this.host.audit(
        p,
        "content.audience",
        id,
        `Let ${audience === "everyone" ? audience : `only ${audience === "team" ? "the team" : group ? `members in the group ${group}` : audience}`} open this ${this.host.one(row.type)}`,
      );
      if (live) this.host.notifyContent("content.published", changed, path);
      // Pages open to everyone aren't found by the name of one that isn't.
      this.host.renameLinked(id);
    });
    if (live) this.host.emit(row.type, id);
    return this.host.head(p, id);
  }

  /**
   * Make an item someone else's, such as after they leave. Visitors see the new name at once, and
   * what a role opens as “own” follows. Only for who manages people, since it gives and takes access.
   */
  setAuthor(p: Principal, id: string, personId: string): Doc {
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "write",
      table: row.type,
      to: `change this ${this.host.one(row.type)}`,
      record: row,
    });
    this.host.allow(p, "change who made something");
    const person = this.host.worker(personId);
    if (row.createdBy !== person.id) {
      this.host.change(() => {
        this.host.db.documents
          .find({ id })
          .set({ createdBy: person.id, updatedAt: this.host.now() });
        // It's theirs now, so it isn't also shared with them.
        this.host.db.shares.find({ documentId: id, principalId: person.id }).remove();
        this.host.audit(p, "content.author", id, `Changed who a ${this.host.one(row.type)} is by`);
      });
      if (row.publishedVersionId) this.host.emit(row.type, id);
    }
    return this.host.head(p, id);
  }
}
