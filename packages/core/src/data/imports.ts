import type { Principal } from "../access/principal.ts";
import type { BrokerHost } from "./members.ts";

/** What came from another site, so an import can run again without making anything twice. */
export class Imports {
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  /** Sources content was imported from, e.g. `wordpress:example.com`. */
  sources(p: Principal): string[] {
    this.host.allow(p, { can: "see", table: "settings", to: "see what was imported" });
    const rows = this.host.db.ask<{
      source: string;
    }>("SELECT DISTINCT source FROM imports ORDER BY source");
    return rows.map((r) => r.source);
  }

  /** What was already imported from `source`: external id → local id. Lets an import run again safely. */
  find(p: Principal, source: string): Map<string, string> {
    this.host.allow(p, { can: "see", table: "settings", to: "see what was imported" });
    const rows = this.host.db.imports.find({ source }).all();
    return new Map(rows.map((r) => [r.externalId, r.localId]));
  }

  /**
   * The email addresses that go along to another system: by comment, and by who runs the site. A
   * member's comments have the address of their account.
   */
  addresses(p: Principal): { comments: Map<string, string>; people: Map<string, string> } {
    for (const table of ["settings", "members", "people"])
      this.host.allow(p, {
        can: table === "settings" ? "write" : "see",
        table,
        to: "take email addresses elsewhere",
        person: true,
      });
    const { db } = this.host;
    const comments = db.ask<{ id: string; email: string }>(
      `SELECT c.id, coalesce(json_extract(v.data, '$.email'), m.email, p.email) AS email
       FROM documents c JOIN versions v ON v.id = COALESCE(c.published_version_id, c.draft_version_id)
       LEFT JOIN members m ON m.id = json_extract(v.data, '$.member')
       LEFT JOIN principals p ON p.id = json_extract(v.data, '$.principal')
       WHERE c.type = 'comments' AND coalesce(json_extract(v.data, '$.email'), m.email, p.email) IS NOT NULL`,
    );
    const people = db.principals.find({ kind: "user", email: { $exists: true } }).all();
    return {
      comments: new Map(comments.map((c) => [c.id, c.email])),
      people: new Map(people.map((one) => [one.id, one.email ?? ""])),
    };
  }

  /** Someone takes the site's content elsewhere. It says so in the activity log. */
  takeOut(p: Principal, where: string): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "take the site's content elsewhere",
      person: true,
    });
    this.host.change(() =>
      this.host.audit(p, "content.export", "site", `Downloaded the site's content for ${where}`),
    );
  }

  record(p: Principal, source: string, externalId: string, localId: string): void {
    this.host.allow(p, { can: "write", table: "settings", to: "import content" });
    this.host.db.imports.put({ source, externalId, localId });
  }
}
