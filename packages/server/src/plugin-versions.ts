import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Broker,
  ContentFlurryError,
  errorFields,
  type Logger,
  olderVersion,
  type PluginVersion,
  type Principal,
  parseThemeReleases,
  type ThemeRelease,
} from "@contentflurry/core";
import {
  describePermission,
  isPluginSource,
  type LoadedPlugin,
  loadPluginFiles,
  type PluginHost,
  pluginTypes,
  readPluginSources,
} from "@contentflurry/plugins";
import { combine, sameFiles } from "./themes.ts";

/** Plenty for a plugin; a proposal over this is refused. */
const limits = { files: 50, bytes: 256 * 1024 } as const;

/** A plugin that comes with ContentFlurry. */
export interface ShelfEntry {
  /** Its name, from its manifest. */
  id: string;
  /** What it's called in the admin, and what it's for. */
  label: string;
  blurb: string;
  folder: string;
  /** The page it shows on, when it isn't every page: it needs one with one of these addresses. */
  page?: { title: string; slugs: string[] };
}

export interface PluginOffer extends Omit<ShelfEntry, "folder"> {
  version: string;
  permissions: string[];
  /** The same in plain words. */
  asks: string[];
  /** Content types it keeps its data in. */
  types: string[];
}

/** A newer version of a built-in plugin in use. */
export interface PluginUpdate {
  name: string;
  label: string;
  from: string | null;
  to: string | null;
  releases: ThemeRelease[];
  /** Whether the plugin in use was changed here, by Claude. */
  changed: boolean;
  /** Whether those changes and the new version touch the same places. */
  clash: boolean;
}

interface FoundUpdate extends PluginUpdate {
  active: PluginVersion;
  theirs: Record<string, string>;
  merged: Record<string, string>;
}

/**
 * Plugin versions: an agent proposes plugin source (a change to an existing plugin or a new one),
 * the site checks it loads, and the owner switches to it on the Plugins page. Its permissions still
 * need the owner's approval before it runs. A plugin folder stays the original, so switching back
 * to it (or to an earlier version) is the rollback.
 *
 * Built-in plugins come from the shelf (D-101). Adding one stores a copy as a version, so a new
 * ContentFlurry never changes a plugin by itself: the owner is offered the newer one, with what it
 * asks for that's new.
 */
export class SitePlugins {
  private readonly broker: Broker;
  private readonly host: PluginHost;
  private readonly folders: Map<string, LoadedPlugin>;
  private readonly log: Logger;
  private readonly shelf: readonly ShelfEntry[];

  constructor(options: {
    broker: Broker;
    host: PluginHost;
    /** The plugins loaded from folders named in the config. */
    folders: readonly LoadedPlugin[];
    log: Logger;
    shelf?: readonly ShelfEntry[];
  }) {
    this.broker = options.broker;
    this.host = options.host;
    this.folders = new Map(options.folders.map((p) => [p.info.name, p]));
    this.log = options.log;
    this.shelf = options.shelf ?? [];
    this.broker.onPluginVersionChange((name, version) =>
      this.switchTo(name, version?.files ?? null, version?.id),
    );
  }

  /** Load the versions the owner chose earlier, over the folders. Call once at start. */
  async start(): Promise<void> {
    for (const version of this.broker.activePluginVersions()) {
      await this.switchTo(version.name, version.files, version.id);
    }
    // What a removed plugin stored is still there: the owner can read it, and AI agents can't.
    for (const { name, files } of this.broker.removedPluginVersions()) {
      if (this.folders.has(name)) continue;
      try {
        this.broker.setPluginTypes(pluginTypes([await loadPluginFiles(files, name)]));
      } catch (err) {
        this.log.error("A removed plugin's data can't be shown", {
          plugin: name,
          ...errorFields(err),
        });
      }
    }
  }

  /** The built-in plugin called `name`, or null for any other. */
  entry(name: string): Omit<ShelfEntry, "folder"> | null {
    return this.shelf.find((e) => e.id === name) ?? null;
  }

  /** Built-in plugins the site doesn't have yet. */
  async offers(p: Principal): Promise<PluginOffer[]> {
    this.broker.pluginVersions(p);
    return Promise.all(
      this.shelf
        .filter((e) => !this.host.has(e.id))
        .map(async ({ folder, ...entry }) => {
          const { info } = await loadPluginFiles(readPluginSources(folder), entry.id);
          return {
            ...entry,
            version: info.version,
            permissions: info.permissions,
            asks: info.permissions.map(describePermission),
            types: Object.keys(info.types),
          };
        }),
    );
  }

  /** Add a built-in plugin and turn it on, with the permissions the owner was shown. */
  async add(p: Principal, name: string, shown: readonly string[]): Promise<void> {
    const entry = this.shelf.find((e) => e.id === name);
    if (!entry) throw new ContentFlurryError("CF-PLG005", { name });
    if (this.host.has(name))
      throw new ContentFlurryError("CF-PLG006", {
        name: entry.label,
        reason: "your site already has it",
      });
    this.broker.mayChangePlugins(p, "add a plugin");
    const files = readPluginSources(entry.folder);
    const { info } = await loadPluginFiles(files, name);
    const taken = Object.keys(info.types).find(
      (t) => this.broker.types[t] && !this.broker.isPrivateType(t),
    );
    if (taken)
      throw new ContentFlurryError("CF-PLG006", {
        name: entry.label,
        reason: `your site already has a content type called “${taken}”`,
      });
    const { id } = this.broker.proposePlugin(p, name, files, `Added ${entry.label}`, {
      base: { theme: name, files },
    });
    await this.broker.usePluginVersion(p, name, id);
    this.broker.approvePlugin(
      p,
      name,
      info.permissions.filter((x) => shown.includes(x)),
    );
  }

  /** Take a plugin off the site. Its data and versions stay. */
  async remove(p: Principal, name: string): Promise<void> {
    if (this.folders.has(name)) throw new ContentFlurryError("CF-PLG009", { name });
    await this.broker.removePlugin(p, name);
  }

  /** The newer version of a built-in plugin in use, or null when there's nothing to update. */
  update(p: Principal, name: string): PluginUpdate | null {
    const found = this.findUpdate(p, name);
    if (!found) return null;
    const { active: _, theirs: __, merged: ___, ...update } = found;
    return update;
  }

  private findUpdate(p: Principal, name: string): FoundUpdate | null {
    this.broker.pluginVersions(p);
    const entry = this.shelf.find((e) => e.id === name);
    const active = this.broker.activePluginVersions().find((v) => v.name === name);
    if (!entry || !active?.base) return null;
    const old = active.base.files;
    const theirs = readPluginSources(entry.folder);
    if (sameFiles(old, theirs) || sameFiles(active.files, theirs)) return null;
    const [from, to] = [versionIn(old), versionIn(theirs)];
    // An older ContentFlurry brings an older plugin; that's not an update.
    if (olderVersion(to, from)) return null;
    const { merged, clashes } = combine(old, active.files, theirs);
    const { releases } = parseThemeReleases(
      readFileSync(join(entry.folder, "package.json"), "utf8"),
    );
    return {
      name,
      label: entry.label,
      from,
      to,
      releases: releases.filter((r) => olderVersion(from, r.version)),
      changed: !sameFiles(active.files, old),
      clash: clashes.length > 0,
      active,
      theirs,
      merged,
    };
  }

  /** What an update would put live: with Claude's changes, or (`plain`) as it comes. */
  private async updated(p: Principal, name: string, plain: boolean) {
    const found = this.findUpdate(p, name);
    if (!found)
      throw new ContentFlurryError("CF-PLG007", { name: this.entry(name)?.label ?? name });
    if (!plain && found.clash) throw new ContentFlurryError("CF-PLG008", { name: found.label });
    const files = plain ? found.theirs : found.merged;
    return { found, files, loaded: await loadPluginFiles(files, name) };
  }

  /** Permissions an update asks for that the owner hasn't approved, with each in plain words. */
  async newPermissions(
    p: Principal,
    name: string,
    plain: boolean,
  ): Promise<{ permission: string; asks: string }[]> {
    const { loaded } = await this.updated(p, name, plain);
    const { approved } = this.broker.pluginState(name);
    return loaded.info.permissions
      .filter((x) => !approved.includes(x))
      .map((permission) => ({ permission, asks: describePermission(permission) }));
  }

  /**
   * Put the newer version in use. The one in use until now is kept, so this can be undone. `shown`
   * is the new permissions the owner saw; anything else it asks for still waits for approval. A
   * plugin that's off stays off.
   */
  async applyUpdate(
    p: Principal,
    name: string,
    plain: boolean,
    shown: readonly string[],
  ): Promise<void> {
    this.broker.mayChangePlugins(p, "update a plugin");
    const { found, files, loaded } = await this.updated(p, name, plain);
    const kept = found.changed ? `, ${plain ? "without" : "with"} Claude's changes` : "";
    const { id } = this.broker.proposePlugin(
      p,
      name,
      files,
      `Updated ${found.label}${found.to ? ` to ${found.to}` : ""}${kept}`,
      { base: { theme: name, files: found.theirs }, replaces: found.active.id },
    );
    const { status, approved } = this.broker.pluginState(name);
    await this.broker.usePluginVersion(p, name, id);
    const allowed = loaded.info.permissions.filter(
      (x) => approved.includes(x) || shown.includes(x),
    );
    if (status === "active" && allowed.some((x) => !approved.includes(x)))
      this.broker.approvePlugin(p, name, allowed);
  }

  /** Installed plugins, for an agent to see what exists. */
  list(): { name: string; version: string; description: string }[] {
    return this.host.list().map(({ plugin: { info } }) => ({
      name: info.name,
      version: info.version,
      description: info.description,
    }));
  }

  /**
   * Use a plugin folder as it is now, after its author changed it. `was` is the name it had before.
   * `version`: the owner chose one in the admin, which stays in use over the folder. `waiting`: it
   * needs the owner's approval, or is turned off.
   */
  reload(plugin: LoadedPlugin, was?: string): "used" | "version" | "waiting" {
    const { name } = plugin.info;
    this.broker.setPluginTypes(pluginTypes([plugin]));
    if (was && was !== name) {
      this.folders.delete(was);
      if (!this.hasVersion(was)) this.host.remove(was);
    }
    this.folders.set(name, plugin);
    if (this.hasVersion(name)) return "version";
    this.host.replace(plugin);
    return this.host.isActive(name) ? "used" : "waiting";
  }

  private hasVersion(name: string): boolean {
    return this.broker.activePluginVersions().some((v) => v.name === name);
  }

  hasFolder(name: string): boolean {
    return this.folders.has(name);
  }

  /** The source of a plugin as it runs now, by path; empty for a plugin that doesn't exist yet. */
  sources(name: string): Record<string, string> {
    return this.host.has(name) ? { ...this.host.status(name).plugin.sources } : {};
  }

  /**
   * Store changed files (null deletes one) as a new version of plugin `name`, on top of the version
   * in use, or as a new plugin. Refuses source that doesn't load or whose manifest names another plugin.
   */
  async propose(
    p: Principal,
    name: string,
    changes: Record<string, string | null>,
    note: string,
  ): Promise<{ id: string; permissions: string[] }> {
    const files = this.sources(name);
    for (const [path, text] of Object.entries(changes)) {
      if (!isPluginSource(path)) throw new ContentFlurryError("CF-PLG003", { path });
      if (text === null) delete files[path];
      else files[path] = text;
    }
    const bytes = Object.values(files).reduce((n, t) => n + Buffer.byteLength(t), 0);
    const count = Object.keys(files).length;
    if (count > limits.files || bytes > limits.bytes) {
      throw new ContentFlurryError("CF-PLG004", {
        detail: `${count} files, ${bytes} bytes`,
        ...limits,
      });
    }
    const loaded = await loadPluginFiles(files, `${name} (proposed)`);
    if (loaded.info.name !== name) {
      throw new ContentFlurryError("CF-PLG001", {
        dir: name,
        reason: `its manifest is named "${loaded.info.name}"`,
      });
    }
    const { id } = this.broker.proposePlugin(p, name, files, note, {
      base: this.broker.activePluginVersions().find((v) => v.name === name)?.base ?? undefined,
    });
    return { id, permissions: loaded.info.permissions };
  }

  private async switchTo(
    name: string,
    files: Record<string, string> | null,
    version?: string,
  ): Promise<void> {
    try {
      const plugin = files ? await loadPluginFiles(files, name, version) : this.folders.get(name);
      if (!plugin) {
        this.host.remove(name);
        return;
      }
      this.broker.setPluginTypes(pluginTypes([plugin]));
      this.host.replace(plugin);
    } catch (err) {
      this.log.error("Plugin version could not be used", {
        plugin: name,
        ...errorFields(err),
      });
    }
  }
}

/** The version a plugin's own source names. */
const versionIn = (files: Record<string, string>) =>
  /\bversion:\s*"(\d+\.\d+\.\d+)"/.exec(files["plugin.ts"] ?? "")?.[1] ?? null;
