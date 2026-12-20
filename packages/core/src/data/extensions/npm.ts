import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { ExtensionKind } from "../broker/types.ts";
import type { Database } from "../database.ts";
import type { BrokerHost } from "../members.ts";
import type { RowOf } from "../tables.ts";
import type { NpmPackage, PackageVersion } from "../updates.ts";
import type { ExtensionVersions } from "./versions.ts";

const toPackage = (r: RowOf<"npmPackages">): NpmPackage => ({
  package: r.package,
  version: r.version,
  files: r.files,
  fonts: r.fonts,
  about: r.about,
});

interface NpmHost extends BrokerHost {
  clock(): Date;
  versions: ExtensionVersions;
}

/** Themes and plugins on npm, as they were when someone looked. */
export class NpmPackages {
  private readonly host: NpmHost;

  constructor(host: NpmHost) {
    this.host = host;
  }

  /** Refuse now if `p` may not look on npm. Asking npm is for people, never for Claude. */
  checkMayLook(p: Principal, kind: ExtensionKind): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: `look for ${kind}s on npm`,
      person: true,
    });
  }

  /** One version of a package, or the one npm had when someone last looked. */
  get(kind: ExtensionKind, name: string, version?: string): NpmPackage | null {
    const row = this.host.db.npmPackages
      .find({ kind, package: name, ...(version ? { version } : {}) })
      .newest("lookedAt")
      .first();
    return row ? toPackage(row) : null;
  }

  /** Remember a version npm has, so what's used later is what was shown. */
  keep(kind: ExtensionKind, found: NpmPackage): void {
    this.host.tx(() => {
      const { package: name, version, about } = found;
      const known = this.host.db.npmPackages.find({ kind, package: name, version });
      const lookedAt = this.host.now();
      // A version the site already has keeps its files, because those are the ones someone agreed to.
      if (known.any()) known.set({ about, lookedAt });
      else this.host.db.npmPackages.add({ kind, ...found, lookedAt });
      // Ones that were only looked at are forgotten after a day, except the newest of one the site has.
      const dayAgo = new Date(this.host.clock().getTime() - 86_400_000).toISOString();
      this.host.db
        .prepare(
          `DELETE FROM npm_packages AS t WHERE looked_at < ? AND listed = 0
           AND NOT EXISTS (SELECT 1 FROM extension_versions v WHERE v.kind = t.kind
             AND json_extract(v.source, '$.package') = t.package AND json_extract(v.source, '$.version') = t.version)
           AND NOT (t.looked_at = (SELECT max(looked_at) FROM npm_packages n WHERE n.kind = t.kind AND n.package = t.package)
             AND (EXISTS (SELECT 1 FROM npm_packages l WHERE l.kind = t.kind AND l.package = t.package AND l.listed = 1)
               OR EXISTS (SELECT 1 FROM extension_versions a WHERE a.kind = t.kind AND a.status = 'active'
                 AND json_extract(a.source, '$.package') = t.package)))`,
        )
        .run(dayAgo);
    });
  }

  /** The themes from npm this site has, each in the version it last used. */
  themes(): NpmPackage[] {
    const listed = this.host.db.npmPackages.find({ kind: "theme", listed: true });
    return listed.oldest("package").all().map(toPackage);
  }

  /** Take a theme from npm off the Theme page. Its versions and settings stay, so it can come back. */
  removeTheme(p: Principal, name: string): void {
    this.host.allow(p, { can: "delete", table: "themes", to: "remove a theme" });
    if (this.host.versions.active("theme")?.source?.package === name)
      throw new ContentFlurryError("CF-THM011", { name });
    this.host.change(() => {
      const changes = this.host.db.npmPackages
        .find({ kind: "theme", package: name, listed: true })
        .set({ listed: false });
      if (changes) this.host.audit(p, "theme.remove", `theme:${name}`, `Removed the theme ${name}`);
    });
  }
}

/** Show a version of a theme from npm on the Theme page, instead of the one before. */
export function listTheme(db: Database, source: PackageVersion): void {
  const kind = "theme";
  db.npmPackages.find({ kind, package: source.package }).set({ listed: false });
  db.npmPackages
    .find({ kind, package: source.package, version: source.version })
    .set({ approved: true, listed: true });
}
