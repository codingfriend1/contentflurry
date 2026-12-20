import type { BrokerHost } from "../members.ts";

const anyId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

interface Named {
  version: string;
  everyone: Set<string>;
  /** Each with the groups of the pages that use it; null for every member. */
  members: Map<string, Set<string | null>>;
}

interface ShownHost extends BrokerHost {
  /** Another one whenever something changed, here or in another program such as Claude's connection. */
  version(): string;
  /** Whether a kind of content is never public, such as messages. */
  isCollected(type: string): boolean;
  /** An item's saved data, without its sensitive fields. */
  withoutSensitive(type: string, data: string): string;
}

/** Where images are shown, and so who may open them. */
export class ShownImages {
  private kept: Named | null = null;
  private readonly host: ShownHost;

  constructor(host: ShownHost) {
    this.host = host;
  }

  /**
   * Whether a visitor may open an image: a live page uses it, an address that's already public
   * leads to it, or someone chose to open it. Anything else is only for people who can see images.
   */
  isPublic(id: string): boolean {
    const row = this.host.db.media.find({ id }).first();
    // In the trash, its address stops working, unless a page that came back shows it.
    return Boolean(row && ((row.open && !row.deletedAt) || this.named().everyone.has(id)));
  }

  /**
   * Whether a signed-in member in these groups may open an image because a page they can open uses
   * it (D-212). Without groups: whether any page for members uses it.
   */
  isForMembers(id: string, groups?: readonly string[]): boolean {
    const by = this.named().members.get(id);
    if (!by) return false;
    return !groups || by.has(null) || groups.some((g) => by.has(g));
  }

  /** The ones anyone may open because a live page or an old address leads to them. */
  publicIds(): ReadonlySet<string> {
    return this.named().everyone;
  }

  /** Ids named in anything live, kept until something is published, unpublished or redirected. */
  private named(): Named {
    const version = this.host.version();
    if (this.kept?.version !== version) {
      const members = new Map<string, Set<string | null>>();
      for (const [id, group] of this.idsIn("members"))
        members.set(id, (members.get(id) ?? new Set()).add(group));
      this.kept = {
        version,
        everyone: new Set(this.idsIn("live").map(([id]) => id)),
        members,
      };
    }
    return this.kept;
  }

  /**
   * Ids named in pages open to everyone ("live"), or in pages for members, each with the group of a
   * page that names it (null for every member).
   */
  private idsIn(which: "live" | "members"): [string, string | null][] {
    const audience = which === "live" ? "everyone" : "members";
    const ids: [string, string | null][] = [];
    const add = (text: string, group: string | null = null) => {
      for (const [id] of text.matchAll(anyId)) ids.push([id, group]);
    };
    const rows = this.host.db
      .prepare(
        `SELECT d.type, d.for_group AS forGroup, v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.deleted_at IS NULL AND d.audience = ?`,
      )
      .iterate(audience) as Iterable<{ type: string; forGroup: string | null; data: string }>;
    for (const row of rows) {
      if (this.host.isCollected(row.type)) continue;
      // An image in a sensitive field isn't on the page, so being live doesn't open it.
      add(this.host.withoutSensitive(row.type, row.data), row.forGroup);
    }
    if (which === "live") {
      for (const { toPath } of this.host.db.ask<{ toPath: string }>(
        "SELECT to_path FROM redirects WHERE to_path LIKE '/media/%'",
      ))
        if (
          !this.host.db.media
            .find({ id: toPath.split("/")[2] ?? "", deletedAt: { $exists: true } })
            .any()
        )
          add(toPath);
    }
    return ids;
  }

  /** Images that a page names, live or draft, whoever may open it. */
  inUse(): Set<string> {
    const ids = new Set<string>();
    const rows = this.host.db
      .prepare(
        `SELECT v.data FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id)
         WHERE d.deleted_at IS NULL`,
      )
      .iterate() as Iterable<{ data: string }>;
    for (const { data } of rows) for (const [id] of data.matchAll(anyId)) ids.add(id);
    return ids;
  }

  /** Items whose draft or live version names an image, whoever may open them. */
  showing(id: string): string[] {
    const rows = this.host.db.ask<{ id: string }>(
      `SELECT DISTINCT d.id FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id)
         WHERE d.deleted_at IS NULL AND instr(v.data, ?) > 0`,
      id,
    );
    return rows.map((r) => r.id);
  }
}
