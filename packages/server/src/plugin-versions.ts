import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Broker,
  ContentFlurryError,
  errorFields,
  isContentFlurryError,
  type Logger,
  type NpmPlugin,
  olderVersion,
  type PluginSource,
  type PluginVersion,
  type Principal,
  parseThemeReleases,
  type ThemeRelease,
} from "@contentflurry/core";
import {
  isPluginSource,
  type LoadedPlugin,
  loadPluginFiles,
  type PluginHost,
  pluginTypes,
  readPluginSources,
  textPieceName,
} from "@contentflurry/plugins";
import { packageFrom } from "./npm.ts";
import { fetchPlugin } from "./npm-plugins.ts";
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

/** A plugin on npm as the site last saw it, with what it would do here. */
export interface NpmOffer extends Omit<NpmPlugin, "files"> {
  name: string;
  description: string;
  permissions: string[];
  asks: string[];
  types: string[];
  /** Why it can't be added to this site, if it can't. */
  problem: string | null;
}

interface FoundUpdate extends PluginUpdate {
  active: PluginVersion;
  source: PluginSource | undefined;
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
  private readonly npm: typeof fetch | null;

  constructor(options: {
    broker: Broker;
    host: PluginHost;
    /** The plugins loaded from folders named in the config. */
    folders: readonly LoadedPlugin[];
    log: Logger;
    shelf?: readonly ShelfEntry[];
    /** How to reach npm. Without it, plugins from npm aren't offered. */
    npm?: typeof fetch;
  }) {
    this.broker = options.broker;
    this.host = options.host;
    this.folders = new Map(options.folders.map((p) => [p.info.name, p]));
    this.log = options.log;
    this.shelf = options.shelf ?? [];
    this.npm = options.npm ?? null;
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
            asks: info.permissions.map((x) => this.host.describe(x)),
            types: privateTypes(info.types),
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
    const problem = await this.typeProblem(name, info, null);
    if (problem) throw new ContentFlurryError("CF-PLG006", { name: entry.label, reason: problem });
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

  /**
   * Why a plugin can't have the content types it wants, or null when it can. What another plugin
   * stored, even one that was removed long ago, must never be handed to one that picks its name.
   */
  private async typeProblem(
    name: string,
    info: LoadedPlugin["info"],
    source: PluginSource | null,
  ): Promise<string | null> {
    let own: string[] = [];
    if (this.host.has(name)) own = Object.keys(this.host.status(name).plugin.info.types);
    else {
      const before = this.broker.removedPluginVersions().find((v) => v.name === name);
      if (before && before.source?.package !== source?.package)
        return `your site had another plugin called “${name}”, and what that one kept isn't for this one`;
      if (before) {
        try {
          own = Object.keys((await loadPluginFiles(before.files, name)).info.types);
        } catch {
          // It can't say what was its own, so nothing is.
        }
      }
    }
    for (const type of Object.keys(info.types)) {
      if (own.includes(type)) continue;
      if (this.broker.types[type]) return `your site already has a content type called “${type}”`;
      if (this.broker.holdsAny(type)) return `your site still holds “${type}” from another plugin`;
    }
    return null;
  }

  /** Whether this site can get plugins from npm. */
  get offersNpm(): boolean {
    return this.npm !== null;
  }

  /** Ask npm for a plugin by its package's name, and keep the answer. Returns the package. */
  async look(p: Principal, typed: string): Promise<string> {
    this.broker.mayLookForPlugins(p);
    const name = packageFrom(typed);
    await this.fetch(name);
    return name;
  }

  private async fetch(name: string): Promise<void> {
    if (!this.npm) throw new ContentFlurryError("CF-PLG005", { name });
    const found = await fetchPlugin(name, this.npm);
    await this.load(found);
    this.broker.keepNpmPlugin(found);
  }

  /** Load what npm had, with the same limits as anything proposed, and words for someone who didn't write it. */
  private async load(found: NpmPlugin): Promise<LoadedPlugin> {
    const cant = (reason: string) =>
      new ContentFlurryError("CF-PLG012", { name: found.package, reason });
    if (tooLarge(found.files)) throw cant("it's too large for a plugin");
    let plugin: LoadedPlugin;
    try {
      plugin = await loadPluginFiles(found.files, found.package);
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      throw cant(`it doesn't load. ${err.message.replace(/\.$/, "")}`);
    }
    if (plugin.info.version !== found.version)
      throw cant(
        `npm calls it version ${found.version}, but the plugin says it's ${plugin.info.version}`,
      );
    return plugin;
  }

  /** A plugin someone looked up, with what it may do here. Null when nobody did, or a while ago. */
  async npmOffer(p: Principal, name: string): Promise<NpmOffer | null> {
    this.broker.mayLookForPlugins(p);
    const found = this.npm ? this.broker.npmPlugin(name) : null;
    if (!found) return null;
    const { info } = await this.load(found);
    const source = { package: found.package, version: found.version };
    const { files: _, ...rest } = found;
    return {
      ...rest,
      name: info.name,
      description: info.description,
      permissions: info.permissions,
      asks: info.permissions.map((x) => this.host.describe(x)),
      types: privateTypes(info.types),
      problem: this.host.has(info.name)
        ? `your site already has a plugin called “${info.name}”`
        : this.shelf.some((e) => e.id === info.name)
          ? `“${info.name}” is the name of a plugin that comes with ContentFlurry`
          : await this.typeProblem(info.name, info, source),
    };
  }

  /** Add the plugin that was shown, with the permissions that were shown. Returns its name. */
  async addFromNpm(
    p: Principal,
    name: string,
    version: string,
    shown: readonly string[],
  ): Promise<string> {
    const offer = await this.npmOffer(p, name);
    const found = this.broker.npmPlugin(name);
    if (!offer || !found || found.version !== version)
      throw new ContentFlurryError("CF-PLG013", { name });
    if (offer.problem)
      throw new ContentFlurryError("CF-PLG006", { name: offer.name, reason: offer.problem });
    this.broker.mayChangePlugins(p, "add a plugin");
    const { id } = this.broker.proposePlugin(
      p,
      offer.name,
      found.files,
      `Added ${offer.name} ${version} from npm (${name})`,
      { base: { theme: offer.name, files: found.files }, source: { package: name, version } },
    );
    await this.broker.usePluginVersion(p, offer.name, id);
    this.broker.approvePlugin(
      p,
      offer.name,
      offer.permissions.filter((x) => shown.includes(x)),
    );
    return offer.name;
  }

  /** The npm package a plugin in use came from. */
  npmSource(name: string): PluginSource | null {
    return this.broker.activePluginVersions().find((v) => v.name === name)?.source ?? null;
  }

  /** Ask npm for a newer version of one plugin now. */
  async checkNpm(p: Principal, name: string): Promise<void> {
    this.broker.mayLookForPlugins(p);
    const source = this.npmSource(name);
    if (source) await this.fetch(source.package);
  }

  /** The same for every plugin from npm, for the daily look the owner turned on (D-098). */
  async checkAllNpm(): Promise<void> {
    if (!this.npm) return;
    for (const { source } of this.broker.activePluginVersions()) {
      if (!source) continue;
      try {
        await this.fetch(source.package);
      } catch (err) {
        this.log.warn("Couldn't check a plugin for a new version", {
          package: source.package,
          ...errorFields(err),
        });
      }
    }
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
    const { active: _, theirs: __, merged: ___, source: ____, ...update } = found;
    return update;
  }

  private findUpdate(p: Principal, name: string): FoundUpdate | null {
    this.broker.pluginVersions(p);
    const active = this.broker.activePluginVersions().find((v) => v.name === name);
    if (!active?.base) return null;
    const next = this.newest(name, active.source);
    if (!next) return null;
    const old = active.base.files;
    const theirs = next.files;
    if (sameFiles(old, theirs) || sameFiles(active.files, theirs)) return null;
    const from = active.source?.version ?? versionIn(old);
    const to = next.source?.version ?? versionIn(theirs);
    // An older ContentFlurry brings an older plugin; that's not an update.
    if (olderVersion(to, from)) return null;
    const { merged, clashes } = combine(old, active.files, theirs);
    return {
      name,
      label: next.label,
      from,
      to,
      releases: next.releases.filter((r) => olderVersion(from, r.version)),
      changed: !sameFiles(active.files, old),
      clash: clashes.length > 0,
      active,
      source: next.source,
      theirs,
      merged,
    };
  }

  /** The newest version of a plugin in use that this site has seen, from npm or from ContentFlurry. */
  private newest(name: string, source: PluginSource | null) {
    if (source) {
      const found = this.broker.npmPlugin(source.package);
      if (!found) return null;
      return {
        label: name,
        files: found.files,
        releases: found.about.releases as ThemeRelease[],
        source: { package: found.package, version: found.version },
      };
    }
    const entry = this.shelf.find((e) => e.id === name);
    if (!entry) return null;
    return {
      label: entry.label,
      files: readPluginSources(entry.folder),
      releases: parseThemeReleases(readFileSync(join(entry.folder, "package.json"), "utf8"))
        .releases,
      source: undefined,
    };
  }

  /** What an update would put live: with Claude's changes, or (`plain`) as it comes. */
  private async updated(p: Principal, name: string, plain: boolean) {
    const found = this.findUpdate(p, name);
    if (!found)
      throw new ContentFlurryError("CF-PLG007", { name: this.entry(name)?.label ?? name });
    if (!plain && found.clash) throw new ContentFlurryError("CF-PLG008", { name: found.label });
    const files = plain ? found.theirs : found.merged;
    const loaded = await loadPluginFiles(files, name);
    const problem =
      loaded.info.name === name
        ? await this.typeProblem(name, loaded.info, found.source ?? null)
        : `it's called “${loaded.info.name}” now`;
    if (problem) throw new ContentFlurryError("CF-PLG012", { name: found.label, reason: problem });
    return { found, files, loaded };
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
      .map((permission) => ({ permission, asks: this.host.describe(permission) }));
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
    version?: string,
  ): Promise<void> {
    this.broker.mayChangePlugins(p, "update a plugin");
    const { found, files, loaded } = await this.updated(p, name, plain);
    // npm may have had a newer one since the page was opened.
    if (version !== undefined && version !== (found.to ?? ""))
      throw new ContentFlurryError("CF-PLG013", { name: found.label });
    const kept = found.changed ? `, ${plain ? "without" : "with"} Claude's changes` : "";
    const { id } = this.broker.proposePlugin(
      p,
      name,
      files,
      `Updated ${found.label}${found.to ? ` to ${found.to}` : ""}${kept}`,
      {
        base: { theme: name, files: found.theirs },
        replaces: found.active.id,
        source: found.source,
      },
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
  list(): { name: string; version: string; description: string; inText?: string[] }[] {
    const pieces = this.host.textPieces().filter((x) => this.host.isActive(x.plugin));
    const lines = (name: string) =>
      pieces.filter((x) => x.plugin === name).map((x) => `::plugin ${textPieceName(x, pieces)}`);
    return this.host.list().map(({ plugin: { info } }) => ({
      name: info.name,
      version: info.version,
      description: info.description,
      ...(lines(info.name).length ? { inText: lines(info.name) } : {}),
    }));
  }

  /**
   * Use a plugin folder as it is now, after its author changed it. `was` is the name it had before.
   * `version`: the owner chose one in the admin, which stays in use over the folder. `waiting`: it
   * needs the owner's approval, or is turned off.
   */
  reload(plugin: LoadedPlugin, was?: string): "used" | "version" | "waiting" {
    const { name } = plugin.info;
    this.useTypes(plugin);
    if (was && was !== name) {
      this.folders.delete(was);
      if (!this.hasVersion(was)) this.host.remove(was);
    }
    this.folders.set(name, plugin);
    if (this.hasVersion(name)) return "version";
    this.host.replace(plugin);
    return this.host.isActive(name) ? "used" : "waiting";
  }

  private useTypes(plugin: LoadedPlugin): void {
    for (const type of this.broker.setPluginTypes(pluginTypes([plugin])))
      this.log.warn("A plugin's content stays private: some was stored before it had pages", {
        plugin: plugin.info.name,
        type,
      });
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
    const large = tooLarge(files);
    if (large) throw new ContentFlurryError("CF-PLG004", { detail: large, ...limits });
    const loaded = await loadPluginFiles(files, `${name} (proposed)`);
    if (loaded.info.name !== name) {
      throw new ContentFlurryError("CF-PLG001", {
        dir: name,
        reason: `its manifest is named "${loaded.info.name}"`,
      });
    }
    const live = this.broker.activePluginVersions().find((v) => v.name === name);
    const { id } = this.broker.proposePlugin(p, name, files, note, {
      base: live?.base ?? undefined,
      source: live?.source ?? undefined,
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
      this.useTypes(plugin);
      this.host.replace(plugin);
    } catch (err) {
      this.log.error("Plugin version could not be used", {
        plugin: name,
        ...errorFields(err),
      });
    }
  }
}

/** What it keeps for itself. Types with pages are listed with what it may do. */
const privateTypes = (types: LoadedPlugin["info"]["types"]): string[] =>
  Object.keys(types).filter((t) => !types[t]?.route);

/** How much a plugin has when that's more than it may, or null. */
function tooLarge(files: Record<string, string>): string | null {
  const bytes = Object.values(files).reduce((n, t) => n + Buffer.byteLength(t), 0);
  const count = Object.keys(files).length;
  return count > limits.files || bytes > limits.bytes ? `${count} files, ${bytes} bytes` : null;
}

/** The version a plugin's own source names. */
const versionIn = (files: Record<string, string>) =>
  /\bversion:\s*"(\d+\.\d+\.\d+)"/.exec(files["plugin.ts"] ?? "")?.[1] ?? null;
