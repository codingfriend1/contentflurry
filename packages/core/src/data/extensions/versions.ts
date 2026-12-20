import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { uuidv7 } from "../broker/helpers.ts";
import type {
  ExtensionKind,
  ExtensionVersion,
  NewVersion,
  VersionListener,
} from "../broker/types.ts";
import type { BrokerHost } from "../members.ts";
import type { RowOf } from "../tables.ts";
import type { PackageVersion } from "../updates.ts";
import { listTheme } from "./npm.ts";

/** A site has one theme at a time, so its versions share one name. */
export const siteTheme = "site";

const toVersion = ({ kind: _, ...row }: RowOf<"extensionVersions">): ExtensionVersion => row;

interface VersionHost extends BrokerHost {
  /** Tell webhooks and plugins. */
  notify(event: "site.theme_changed", about: { version: string | null }): void;
  changed(tags: string[]): void;
}

/** The versions of the theme and the plugins, the same for both (D-156). */
export class ExtensionVersions {
  private readonly listeners: Record<ExtensionKind, Set<VersionListener>> = {
    theme: new Set(),
    plugin: new Set(),
  };
  private readonly host: VersionHost;

  constructor(host: VersionHost) {
    this.host = host;
  }

  /** Newest first, without their files. */
  find(p: Principal, kind: ExtensionKind): Omit<ExtensionVersion, "files" | "base" | "source">[] {
    this.host.allow(p, { can: "see", table: `${kind}s`, to: `see ${kind} versions` });
    return this.host.db.extensionVersions
      .find({ kind })
      .newest("id")
      .limit(200)
      .only("id", "name", "note", "status", "createdBy", "createdAt", "replaces")
      .all();
  }

  get(p: Principal, kind: ExtensionKind, id: string): ExtensionVersion | null {
    this.host.allow(p, { can: "see", table: `${kind}s`, to: `see ${kind} versions` });
    const row = this.host.db.extensionVersions.find({ kind, id }).first();
    return row ? toVersion(row) : null;
  }

  /** Store the complete source of a theme or plugin as a new version. It isn't used until a person says so. */
  create(p: Principal, kind: ExtensionKind, made: NewVersion): ExtensionVersion {
    this.host.allow(p, { can: "create", table: `${kind}s`, to: `propose ${kind} changes` });
    const version: ExtensionVersion = {
      id: uuidv7(),
      name: made.name,
      note: made.note,
      status: "proposed",
      createdBy: p.id,
      createdAt: this.host.now(),
      files: made.files,
      base: made.base ?? null,
      replaces: made.replaces ?? null,
      source: made.source ?? null,
    };
    this.host.change(() => {
      this.host.db.extensionVersions.add({ kind, ...version });
      this.host.audit(
        p,
        `${kind}.propose`,
        `${kind}:${kind === "theme" ? version.id : made.name}`,
        `Proposed a change to ${kind === "theme" ? "the theme" : `plugin ${made.name}`}: ${made.note}`,
      );
    });
    return version;
  }

  /** The version in use. Null when it's the folder named in the config, or there's none. For the site itself. */
  active(kind: ExtensionKind, name = siteTheme): ExtensionVersion | null {
    const row = this.host.db.extensionVersions.find({ kind, name, status: "active" }).first();
    return row ? toVersion(row) : null;
  }

  allActive(kind: ExtensionKind): ExtensionVersion[] {
    return this.host.db.extensionVersions.find({ kind, status: "active" }).all().map(toVersion);
  }

  /**
   * Switch to a version, or back to the folder with `null`. Agents propose, people decide
   * (invariant 9). Earlier versions stay, so this is also how to go back.
   */
  async use(p: Principal, kind: ExtensionKind, name: string, id: string | null): Promise<void> {
    const version = id ? this.get(p, kind, id) : null;
    if (id && !version) throw new ContentFlurryError("CF-DOC001", { what: `${kind} version`, id });
    this.checkMayUse(p, kind, version?.source);
    if (version && version.name !== name)
      throw new ContentFlurryError("CF-DOC001", {
        what: `version of ${kind} ${name}`,
        id: version.id,
      });
    this.host.change(() => {
      if (kind === "theme" && version?.source) listTheme(this.host.db, version.source);
      this.host.db.extensionVersions
        .find({ kind, name, status: "active" })
        .set({ status: "retired" });
      if (id) this.host.db.extensionVersions.find({ id }).set({ status: "active" });
      const what = kind === "theme" ? "the theme" : `plugin ${name}`;
      this.host.audit(
        p,
        `${kind}.use`,
        `${kind}:${kind === "theme" ? (id ?? "original") : name}`,
        id ? `Switched ${what} to version ${id}` : `Switched ${what} back to its folder`,
      );
      if (kind === "theme") this.host.notify("site.theme_changed", { version: id });
    });
    await this.changed(kind, name);
  }

  /** Called after another version came into use, with that version. Null: its folder, or it was removed. */
  onChange(kind: ExtensionKind, listener: VersionListener): () => void {
    this.listeners[kind].add(listener);
    return () => this.listeners[kind].delete(listener);
  }

  async changed(kind: ExtensionKind, name: string): Promise<void> {
    const version = this.active(kind, name);
    for (const listener of this.listeners[kind]) await listener(name, version);
    // After the swap, so no page is cached with the old version's output.
    if (kind === "plugin") this.host.changed([`plugin:${name}`, "plugins"]);
  }

  /**
   * Refuse now, before anything is stored, if `p` may not use another version. A plugin always asks
   * for a passkey. A theme asks the first time a version from npm is used, because that's code from
   * outside that nobody here agreed to yet, and it has no permissions to approve.
   */
  checkMayUse(p: Principal, kind: ExtensionKind, source: PackageVersion | null = null): void {
    const to = kind === "theme" ? "switch the site's theme" : "change plugins";
    this.host.allow(p, { can: "publish", table: `${kind}s`, to, confirm: kind === "plugin" });
    if (kind === "plugin" || !source) return;
    const { package: name, version } = source;
    const known = this.host.db.npmPackages.find({ kind, package: name, version });
    if (known.only("approved").first()?.approved) return;
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "use a theme from npm",
      person: true,
      confirm: true,
    });
  }

  /**
   * The last version used of each plugin that isn't on a version now: ones that were removed, and
   * ones back on their folder. For the site itself, which still needs a removed plugin's types to
   * keep what it stored readable for the owner and away from AI agents.
   */
  removedPlugins(): ExtensionVersion[] {
    const ids = this.host.db.ask<{ id: string }>(
      `SELECT max(id) AS id FROM extension_versions WHERE kind = 'plugin' AND status = 'retired'
         AND name NOT IN (SELECT name FROM extension_versions WHERE kind = 'plugin' AND status = 'active')
       GROUP BY name`,
    );
    return this.host.db.extensionVersions
      .find({ id: { $in: ids.map((r) => r.id) } })
      .all()
      .map(toVersion);
  }
}
