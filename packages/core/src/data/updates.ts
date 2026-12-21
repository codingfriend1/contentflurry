import type { Principal } from "../access/principal.ts";
import { olderVersion, releasesIn, type ThemeRelease } from "../content/design.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./members.ts";

/** A version of ContentFlurry on npm, as its package describes itself. */
export interface NewRelease {
  version: string;
  /** What changed in each version, newest first. */
  releases: (ThemeRelease & { security: boolean })[];
  /** The oldest Node.js it runs on, when it says. */
  node: string | null;
  /** The number of the database it uses, when it says. A higher one than here means what's stored changes. */
  database?: number | null;
}

/** A version of a package on npm. */
export interface PackageVersion {
  package: string;
  version: string;
}

/** A theme or plugin on npm, as the site saw it when someone looked. */
export interface NpmPackage extends PackageVersion {
  /** Its source, by path. Nothing else in the package is kept, except a theme's fonts. */
  files: Record<string, string>;
  /** A theme's web fonts as base64, by file name. */
  fonts: Record<string, string>;
  /** What its publisher says about it. */
  about: {
    description: string | null;
    publisher: string | null;
    license: string | null;
    repository: string | null;
    /** Why people shouldn't use it any more, when its publisher says so. */
    deprecated: string | null;
    releases: NewRelease["releases"];
  };
}

/** A newer version of the theme or a plugin in use, and whether the changes made to it here can come along. */
export interface ExtensionUpdate {
  label: string;
  /** The version in use and the new one, when it says. */
  from: string | null;
  to: string | null;
  /** What's new since the version in use. */
  releases: ThemeRelease[];
  /** Whether the one in use was changed here, by Claude. */
  changed: boolean;
  /** Files the new version and the changes made here both touched in the same places. */
  clashes: string[];
}

/** What the site knows about newer versions. */
export interface UpdateCheck {
  /** Whether to look once a day. Null until someone has chosen. */
  wanted: boolean | null;
  checkedAt: string | null;
  latest: NewRelease | null;
  /** Why the last look didn't work, or null when it did. */
  problem: string | null;
}

/** Reads a package's description from npm. Null when it isn't one; everything else in it is ignored. */
export function readNewRelease(manifest: unknown): NewRelease | null {
  const m = manifest as {
    name?: unknown;
    version?: unknown;
    releases?: unknown;
    engines?: { node?: unknown };
    database?: unknown;
  } | null;
  if (typeof m !== "object" || m?.name !== "contentflurry") return null;
  // Finished versions only: 0.5.0, never 0.5.0-beta.1.
  if (typeof m.version !== "string" || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(m.version)) return null;
  const node =
    typeof m.engines?.node === "string"
      ? /^>=\s*(\d{1,3}(?:\.\d{1,3}){0,2})$/.exec(m.engines.node)?.[1]
      : null;
  return {
    version: m.version,
    releases: releasesIn(m.releases),
    node: node ?? null,
    database: Number.isSafeInteger(m.database) ? (m.database as number) : null,
  };
}

/** New versions of ContentFlurry: whether to look for them, and installing one (D-098). */
export class Updates {
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  /** Whether the site looks for new versions, and what it found last. */
  get(p: Principal): UpdateCheck {
    this.host.allow(p, { can: "see", table: "settings", to: "see updates", person: true });
    const row = this.host.db.updateCheck.get();
    return {
      wanted: row?.wanted ?? null,
      checkedAt: row?.checkedAt ?? null,
      latest: row?.latest ? (JSON.parse(row.latest) as NewRelease) : null,
      problem: row?.problem ?? null,
    };
  }

  /** Choose whether to look once a day. */
  update(p: Principal, { wanted }: { wanted: boolean }): UpdateCheck {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "choose whether to check for new versions",
      person: true,
    });
    this.host.change(() => {
      this.host.db.updateCheck.save({ ...this.host.db.updateCheck.get(), wanted });
      this.host.audit(
        p,
        "updates.check",
        "updates",
        wanted ? "Turned on checking for new versions" : "Turned off checking for new versions",
      );
    });
    return this.get(p);
  }

  /** Refuse to install `version` unless this person may, and it's the one npm last offered. */
  start(p: Principal, version: string, running: string): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "update ContentFlurry",
      person: true,
    });
    this.host.allow(p, {
      can: "write",
      table: "backups",
      to: "update ContentFlurry",
      confirm: true,
    });
    const latest = this.get(p).latest;
    if (latest?.version !== version || !olderVersion(running, version))
      throw new ContentFlurryError("CF-UPD003", {
        reason: `ContentFlurry ${version} isn't the newest version this site knows of`,
      });
    if (latest.node && olderVersion(process.versions.node, latest.node))
      throw new ContentFlurryError("CF-UPD003", {
        reason: `it needs Node.js ${latest.node} or newer, and this server has ${process.versions.node}`,
      });
    this.host.audit(
      p,
      "updates.install",
      "updates",
      `Started the update from ContentFlurry ${running} to ${version}`,
    );
  }

  /** When the site last looked (0 for never), or null if nobody asked it to. For the site itself. */
  due(): number | null {
    const row = this.host.db.updateCheck.get();
    if (!row?.wanted) return null;
    return row.checkedAt ? Date.parse(row.checkedAt) : 0;
  }

  /** Remember what a look found. After one that didn't work, what was found before stays. */
  record(found: NewRelease | { problem: string }): void {
    this.host.db.updateCheck.save({
      ...this.host.db.updateCheck.get(),
      ...("problem" in found
        ? found
        : { latest: JSON.stringify(found), checkedAt: this.host.now(), problem: null }),
    });
  }
}
