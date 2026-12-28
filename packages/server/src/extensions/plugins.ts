import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ContentFlurryError,
  type ExtensionBase,
  type ExtensionVersion,
  errorFields,
  isContentFlurryError,
  type NewVersion,
  type NpmPackage,
  type PackageVersion,
  type Principal,
  parseThemeReleases,
} from "@contentflurry/core";
import {
  isPluginSource,
  type LoadedPlugin,
  loadPluginFiles,
  type PluginAsk,
  type PluginHost,
  pluginStart,
  pluginTypes,
  readPluginSources,
  textWidgetName,
} from "@contentflurry/plugins";
import {
  type Broken,
  type ExtensionOptions,
  type Newest,
  SiteExtensions,
  type UpdateChoice,
} from "./extensions.ts";
import type { Files } from "./merge.ts";

/** A plugin that comes with ContentFlurry. */
interface ShelfEntry {
  /** Its name, from its manifest. */
  id: string;
  /** What it's called in the admin, and what it's for. */
  label: string;
  blurb: string;
  folder: string;
  /** The page it shows on, when it isn't every page: it needs one with one of these addresses. */
  page?: { title: string; slugs: string[] };
}

/** A private kind a plugin brings, and who looks after it (`PluginContentType.managedBy`). */
interface OwnList {
  type: string;
  managedBy: "admin" | "plugin";
}

interface PluginOffer extends Omit<ShelfEntry, "folder"> {
  version: string;
  permissions: string[];
  /** The same in plain words, and how risky each is. */
  asks: PluginAsk[];
  /** The private kinds it keeps its data in. */
  types: OwnList[];
}

/** A plugin on npm as the site last saw it, with what it would do here. */
export interface NpmOffer extends Omit<NpmPackage, "files" | "fonts"> {
  name: string;
  description: string;
  permissions: string[];
  asks: PluginAsk[];
  types: OwnList[];
  /** Why it can't be added to this site, if it can't. */
  problem: string | null;
}

/**
 * The site's plugins. An agent proposes plugin source (a change to an existing plugin or a new one),
 * the site checks it loads, and the owner switches to it on the Plugins page. Its permissions still
 * need the owner's approval before it runs. A plugin folder stays the original, so switching back
 * to it (or to an earlier version) is the rollback.
 *
 * Built-in plugins come from the shelf (D-101). Adding one stores a copy as a version, so a new
 * ContentFlurry never changes a plugin by itself: the owner is offered the newer one, with what it
 * asks for that's new.
 */
export class SitePlugins extends SiteExtensions {
  protected readonly limits = { files: 50, bytes: 256 * 1024 };
  private readonly host: PluginHost;
  private readonly folders: Map<string, LoadedPlugin>;
  /** Why the version the owner chose doesn't load, by plugin. */
  private readonly unloaded = new Map<string, string>();
  private readonly shelf: readonly ShelfEntry[];

  constructor(
    options: ExtensionOptions & {
      host: PluginHost;
      /** The plugins loaded from folders named in the config. */
      folders: readonly LoadedPlugin[];
      shelf?: readonly ShelfEntry[];
    },
  ) {
    super("plugin", options);
    this.host = options.host;
    this.folders = new Map(options.folders.map((p) => [p.info.name, p]));
    this.shelf = options.shelf ?? [];
    this.broker.extensions.onChange("plugin", (name, version) =>
      this.switchTo(name, version?.files ?? null, version?.id),
    );
  }

  /** Load the versions the owner chose earlier, over the folders. Call once at start. */
  async start(): Promise<void> {
    for (const version of this.broker.extensions.allActive("plugin")) {
      await this.switchTo(version.name, version.files, version.id);
    }
    // What a removed plugin stored is still there: the owner can read it, and AI agents can't.
    for (const { name, files } of this.broker.extensions.removedPlugins()) {
      if (this.folders.has(name)) continue;
      try {
        const types = pluginTypes([await this.load(name, files)]);
        this.broker.pluginKinds.set(types);
        this.broker.pluginKinds.gone(Object.keys(types));
      } catch (err) {
        this.log.error("A removed plugin's data can't be shown", {
          plugin: name,
          ...errorFields(err),
        });
      }
    }
  }

  /** Plugins that are on and can't do their work: they don't load, fail, or wait to be approved again. */
  broken(): Broken[] {
    const found = new Map<string, string>();
    for (const [name, why] of this.unloaded)
      if (this.broker.plugins.state(name).status === "active") found.set(name, why);
    for (const { plugin, state, unapproved } of this.host.find()) {
      const { name } = plugin.info;
      if (found.has(name)) continue;
      const { status, failures, lastError } = state;
      if (lastError && (failures > 0 || status === "disabled")) found.set(name, lastError);
      else if (status === "active" && unapproved.length)
        found.set(name, "it would stop until you approve it again");
    }
    return [...found].map(([name, why]) => ({ what: `the plugin “${name}”`, why }));
  }

  /** The built-in plugin called `name`, or null for any other. */
  entry(name: string): Omit<ShelfEntry, "folder"> | null {
    return this.shelf.find((e) => e.id === name) ?? null;
  }

  /** Built-in plugins the site doesn't have yet. */
  async offers(p: Principal): Promise<PluginOffer[]> {
    this.broker.extensions.find(p, "plugin");
    return Promise.all(
      this.shelf
        .filter((e) => !this.host.has(e.id))
        .map(async ({ folder, ...entry }) => {
          const { info } = await loadPluginFiles(readPluginSources(folder), entry.id);
          return {
            ...entry,
            version: info.version,
            permissions: info.permissions,
            asks: this.host.asksOf(info.permissions),
            types: ownLists(info.types),
          };
        }),
    );
  }

  /** Add a built-in plugin and turn it on, with the permissions the owner was shown. */
  async add(p: Principal, name: string, shown: readonly string[]): Promise<void> {
    const entry = this.shelf.find((e) => e.id === name);
    if (!entry) throw this.none(name);
    if (this.host.has(name))
      throw new ContentFlurryError("CF-PLG006", {
        name: entry.label,
        reason: "your site already has it",
      });
    const files = readPluginSources(entry.folder);
    await this.use(p, { name, files, note: `Added ${entry.label}`, base: { name, files } });
    this.approve(p, name, shown);
  }

  /** Allow what it asks for, as far as the person was shown it. */
  private approve(p: Principal, name: string, shown: readonly string[]): void {
    const asks = this.host.status(name).plugin.info.permissions;
    this.broker.plugins.approve(
      p,
      name,
      asks.filter((x) => this.host.allows({ approved: [...shown] }, x)),
    );
    // What people chose before, such as hearts from an old site, shows at once.
    this.broker.insights.rank();
  }

  /**
   * Why a plugin can't have the content types it wants, or null when it can. What another plugin
   * stored, even one that was removed long ago, must never be handed to one that picks its name.
   */
  private async typeProblem(
    name: string,
    info: LoadedPlugin["info"],
    source: PackageVersion | null,
  ): Promise<string | null> {
    let own: string[] = [];
    if (this.host.has(name)) own = Object.keys(this.host.status(name).plugin.info.types);
    else {
      // One that's there but can't run any more is on its way back too, with a version that can.
      const { extensions } = this.broker;
      const before = [...extensions.allActive("plugin"), ...extensions.removedPlugins()].find(
        (v) => v.name === name,
      );
      if (before && before.source?.package !== source?.package)
        return `your site had another plugin called “${name}”, and what that one kept isn't for this one`;
      if (before) {
        try {
          own = Object.keys((await this.load(name, before.files)).info.types);
        } catch {
          // Too old to say what was its own. The same package is trusted to, and anything else isn't.
          if (source) own = Object.keys(info.types);
        }
      }
    }
    for (const type of Object.keys(info.types)) {
      if (own.includes(type)) continue;
      if (this.broker.types[type] || this.broker.pluginKinds.holdsAny(type))
        return `your site still holds “${type}” from another plugin`;
    }
    return null;
  }

  protected async checkPackage(found: NpmPackage): Promise<LoadedPlugin> {
    const cant = (reason: string) => this.cant(found.package, reason);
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
    this.broker.npm.checkMayLook(p);
    const found = this.offersNpm ? this.broker.npm.get("plugin", name) : null;
    if (!found) return null;
    const { info } = await this.checkPackage(found);
    const source = { package: found.package, version: found.version };
    const { files: _, fonts: __, ...rest } = found;
    return {
      ...rest,
      name: info.name,
      description: info.description,
      permissions: info.permissions,
      asks: this.host.asksOf(info.permissions),
      types: ownLists(info.types),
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
    const found = this.broker.npm.get("plugin", name);
    if (!offer || !found || found.version !== version) throw this.changed(name);
    if (offer.problem)
      throw new ContentFlurryError("CF-PLG006", { name: offer.name, reason: offer.problem });
    await this.use(p, {
      name: offer.name,
      files: found.files,
      note: `Added ${offer.name} ${version} from npm (${name})`,
      base: { name: offer.name, files: found.files },
      source: { package: name, version },
    });
    this.approve(p, offer.name, shown);
    return offer.name;
  }

  /** Take a plugin off the site. Its data and versions stay. */
  async remove(p: Principal, name: string): Promise<void> {
    if (this.folders.has(name)) throw new ContentFlurryError("CF-PLG009", { name });
    await this.broker.plugins.remove(p, name);
  }

  protected newest({ name, source }: ExtensionVersion & { base: ExtensionBase }): Newest | null {
    if (source) {
      const found = this.broker.npm.get("plugin", source.package);
      return (
        found && {
          label: name,
          files: found.files,
          releases: found.about.releases,
          source: { package: found.package, version: found.version },
        }
      );
    }
    const entry = this.shelf.find((e) => e.id === name);
    if (!entry) return null;
    const about = readFileSync(join(entry.folder, "package.json"), "utf8");
    return {
      label: entry.label,
      files: readPluginSources(entry.folder),
      releases: parseThemeReleases(about).releases,
      source: null,
    };
  }

  protected versionIn = (files: Files) =>
    /\bversion:\s*"(\d+\.\d+\.\d+)"/.exec(files[pluginStart(files) ?? ""] ?? "")?.[1] ?? null;
  protected isSource = isPluginSource;
  // One Claude wrote, or the site's own folder: there's nothing newer to look for.
  protected original = () => null;

  protected async check({ name, files, source }: NewVersion): Promise<readonly string[]> {
    const { info } = await loadPluginFiles(files, `${name} (proposed)`);
    if (info.name !== name)
      throw new ContentFlurryError("CF-PLG001", {
        dir: name,
        reason: `its manifest is named "${info.name}"`,
      });
    const reason = await this.typeProblem(name, info, source ?? null);
    if (reason)
      throw new ContentFlurryError("CF-PLG006", { name: this.entry(name)?.label ?? name, reason });
    return info.permissions;
  }

  /** Permissions an update asks for that the owner hasn't approved, with each in plain words. */
  async newPermissions(p: Principal, name: string, plain: boolean): Promise<PluginAsk[]> {
    const loaded = await loadPluginFiles(this.updated(p, name, plain).files, name);
    const state = this.broker.plugins.state(name);
    return this.host.asksOf(loaded.info.permissions.filter((x) => !this.host.allows(state, x)));
  }

  /**
   * `permissions` is what the person saw that's new; anything else it asks for still waits for
   * approval. A plugin that's off stays off.
   */
  override async applyUpdate(p: Principal, name: string, choice: UpdateChoice = {}): Promise<void> {
    const { status, approved } = this.broker.plugins.state(name);
    await super.applyUpdate(p, name, choice);
    const added = choice.permissions ?? [];
    if (status === "active" && added.length) this.approve(p, name, [...approved, ...added]);
  }

  /** Installed plugins, for an agent to see what exists. */
  list(): { name: string; version: string; description: string; inText?: string[] }[] {
    const widgets = this.host.widgets.inText().filter((x) => this.host.isActive(x.plugin));
    const lines = (name: string) =>
      widgets.filter((x) => x.plugin === name).map((x) => `::plugin ${textWidgetName(x, widgets)}`);
    return this.host.find().map(({ plugin: { info } }) => ({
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
    this.host.save(plugin);
    return this.host.isActive(name) ? "used" : "waiting";
  }

  private useTypes(plugin: LoadedPlugin): void {
    for (const type of this.broker.pluginKinds.set(pluginTypes([plugin])))
      this.log.warn("A plugin's content stays private: some was stored before it had pages", {
        plugin: plugin.info.name,
        type,
      });
  }

  private hasVersion(name: string): boolean {
    return this.broker.extensions.allActive("plugin").some((v) => v.name === name);
  }

  hasFolder(name: string): boolean {
    return this.folders.has(name);
  }

  /** The source of a plugin as it runs now, by path; empty for a plugin that doesn't exist yet. */
  sources(name: string): Record<string, string> {
    return this.host.has(name) ? { ...this.host.status(name).plugin.sources } : {};
  }

  /**
   * A stored version. One that comes with ContentFlurry but is too old to run here makes way for the
   * one this ContentFlurry has, so it isn't lost and can be updated. What's new in what it asks for
   * still waits for the owner.
   */
  private async load(name: string, files: Files, version?: string): Promise<LoadedPlugin> {
    try {
      return await loadPluginFiles(files, name, version);
    } catch (err) {
      const entry = this.shelf.find((e) => e.id === name);
      if (!entry || this.folders.has(name)) throw err;
      this.log.warn("A built-in plugin's stored version can't run here, so the newest one does", {
        plugin: name,
        ...errorFields(err),
      });
      return loadPluginFiles(readPluginSources(entry.folder), name);
    }
  }

  private async switchTo(
    name: string,
    files: Record<string, string> | null,
    version?: string,
  ): Promise<void> {
    try {
      const plugin = files ? await this.load(name, files, version) : this.folders.get(name);
      if (!plugin) {
        if (this.host.has(name))
          this.broker.pluginKinds.gone(Object.keys(this.host.status(name).plugin.info.types));
        this.host.remove(name);
        return;
      }
      this.useTypes(plugin);
      this.host.save(plugin);
      this.unloaded.delete(name);
    } catch (err) {
      this.unloaded.set(name, err instanceof Error ? err.message : String(err));
      this.log.error("Plugin version could not be used", {
        plugin: name,
        ...errorFields(err),
      });
    }
  }
}

/** What it keeps private. Kinds that are published are listed with what it may do. */
const ownLists = (types: LoadedPlugin["info"]["types"]): OwnList[] =>
  Object.entries(types)
    .filter(([, { route, drafts }]) => !route && !drafts)
    .map(([type, { managedBy = "admin" }]) => ({ type, managedBy }));
