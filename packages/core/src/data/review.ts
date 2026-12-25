import type { Records } from "@contentflurry/query";
import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import type { Operation, Permission } from "../access/role.ts";
import { keyIdPrefix } from "./api-keys.ts";
import type { Doc } from "./broker/types.ts";
import type { Database } from "./database.ts";

/** What reviewing needs from the broker. */
export interface ReviewHost {
  db: Database;
  types: Readonly<Record<string, ContentType>>;
  /** The types plugins collect in, such as messages from a form. */
  collectedTypes: ReadonlySet<string>;
  holds(p: Principal, op: Operation, type: string, item?: { createdBy: string }): boolean;
  /** The roles someone was given, also while they're paused. */
  rolesOf(id: string): readonly string[];
  withRoles(roles: readonly string[]): { roles: readonly string[]; permissions: Permission[] };
  asKind(p: Principal, type: string, stage: "drafts"): Records<Record<string, unknown>>;
  /** What `ask` finds, or nothing when they may open none of it. */
  unlessRefused<T>(ask: () => T[]): T[];
  /** The item with its newest version, as `p` may see it. */
  head(p: Principal, id: string): Doc;
  authorName(p: Principal, id: string): string;
}

/** Drafts that wait for someone who may publish them. */
export class Review {
  private readonly host: ReviewHost;

  constructor(host: ReviewHost) {
    this.host = host;
  }

  /**
   * Drafts someone has to look at before they go live: written by Claude, a plugin, or a person
   * who can't publish what they wrote, and not already scheduled. Newest first, only types `p` can
   * see drafts of.
   */
  find(p: Principal, limit = 20): { docs: { doc: Doc; by: string }[]; total: number } {
    // Plugin data (such as subscribers) isn't content to review.
    const types = Object.keys(this.host.types).filter(
      (t) => !this.host.collectedTypes.has(t) && this.host.holds(p, "see", t),
    );
    if (!types.length) return { docs: [], total: 0 };
    const people = this.host.db.principals
      .find({ kind: "user", removedAt: { $exists: false } })
      .all();
    const cannot = people.flatMap(({ id }) => {
      // Their roles, even while they're paused: what they left waiting still needs a look.
      const them: Principal = {
        id,
        kind: "user",
        name: "",
        ...this.host.withRoles(this.host.rolesOf(id)),
      };
      const own = { createdBy: id };
      return types
        .filter(
          (t) =>
            this.host.holds(them, "write", t, own) && !this.host.holds(them, "publish", t, own),
        )
        .map((t) => `${id} ${t}`);
    });
    // Not already scheduled, and saved by Claude, a plugin, or someone who can't publish it.
    const waiting = types.flatMap((type) => {
      const them = cannot.filter((one) => one.endsWith(` ${type}`)).map((one) => one.split(" ")[0]);
      const query = [
        { savedBy: { $startsWith: "agent:" } },
        { savedBy: { $startsWith: "plugin:" } },
        { savedBy: { $in: them } },
      ].map((by) => ({ ...by, hasDraft: true, scheduled: false }));
      return this.host.unlessRefused(() =>
        this.host.asKind(p, type, "drafts").find({
          query,
          fields: { id: true, savedBy: true, savedAt: true },
        }),
      );
    });
    waiting.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    const total = waiting.length;
    const rows = waiting
      .slice(0, Math.min(Math.max(limit, 1), 100))
      .map((item) => ({ id: String(item.id), createdBy: String(item.savedBy) }));
    return {
      docs: rows.map((r) => ({
        doc: this.host.head(p, r.id),
        by:
          r.createdBy.startsWith("agent:") && !r.createdBy.startsWith(keyIdPrefix)
            ? "Claude"
            : r.createdBy.startsWith("plugin:")
              ? `the ${r.createdBy.slice(7)} plugin`
              : this.host.authorName(p, r.createdBy),
      })),
      total,
    };
  }
}
