import { type Broker, ContentFlurryError, type Logger, type Principal } from "@contentflurry/core";
import {
  isPluginSource,
  type LoadedPlugin,
  loadPluginFiles,
  type PluginHost,
  pluginTypes,
} from "@contentflurry/plugins";

/** Plenty for a plugin; a proposal over this is refused. */
const limits = { files: 50, bytes: 256 * 1024 } as const;

/**
 * Plugin versions: an agent proposes plugin source (a change to an existing plugin or a new one),
 * the site checks it loads, and the owner switches to it on the Plugins page. Its permissions still
 * need the owner's approval before it runs. A plugin folder stays the original, so switching back
 * to it (or to an earlier version) is the rollback.
 */
export class SitePlugins {
  private readonly broker: Broker;
  private readonly host: PluginHost;
  private readonly folders: ReadonlyMap<string, LoadedPlugin>;
  private readonly log: Logger;

  constructor(options: {
    broker: Broker;
    host: PluginHost;
    /** The plugins loaded from folders named in the config. */
    folders: readonly LoadedPlugin[];
    log: Logger;
  }) {
    this.broker = options.broker;
    this.host = options.host;
    this.folders = new Map(options.folders.map((p) => [p.info.name, p]));
    this.log = options.log;
    this.broker.onPluginVersionChange((name, version) =>
      this.switchTo(name, version?.files ?? null, version?.id),
    );
  }

  /** Load the versions the owner chose earlier, over the folders. Call once at start. */
  async start(): Promise<void> {
    for (const version of this.broker.activePluginVersions()) {
      await this.switchTo(version.name, version.files, version.id);
    }
  }

  /** Installed plugins, for an agent to see what exists. */
  list(): { name: string; version: string; description: string }[] {
    return this.host.list().map(({ plugin: { info } }) => ({
      name: info.name,
      version: info.version,
      description: info.description,
    }));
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
    const { id } = this.broker.proposePlugin(p, name, files, note);
    return { id, permissions: loaded.info.permissions };
  }

  private async switchTo(
    name: string,
    files: Record<string, string> | null,
    version?: string,
  ): Promise<void> {
    try {
      const plugin = files ? await loadPluginFiles(files, name, version) : this.folders.get(name);
      if (!plugin) return;
      this.broker.setPluginTypes(pluginTypes([plugin]));
      this.host.replace(plugin);
    } catch (err) {
      this.log.error("Plugin version could not be used", {
        plugin: name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
