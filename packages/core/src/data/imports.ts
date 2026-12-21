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
