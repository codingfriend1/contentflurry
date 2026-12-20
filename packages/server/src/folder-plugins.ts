import { resolve } from "node:path";
import {
  type Broker,
  ContentFlurryError,
  errorFields,
  isContentFlurryError,
  type Logger,
  publicMessage,
} from "@contentflurry/core";
import { type LoadedPlugin, loadPlugin, pluginTypes } from "@contentflurry/plugins";
import type { Renderer } from "@contentflurry/render";
import type { SitePlugins } from "./extensions/plugins.ts";
import { type FolderChange, watchPlugins } from "./folder-watch.ts";

/**
 * The plugins in the site's own folder, as its settings file lists them. One that won't load is
 * reported and skipped; the site still starts (invariant 8).
 */
export class FolderPlugins {
  readonly loaded: LoadedPlugin[] = [];
  /** What's wrong with each that didn't load, by how the settings file lists it. */
  readonly problems = new Map<string, string>();
  private readonly names = new Map<string, string>();
  private readonly siteDir: string;
  private readonly entries: readonly string[];
  private readonly log: Logger;

  constructor(siteDir: string, entries: readonly string[], log: Logger) {
    this.siteDir = siteDir;
    this.entries = entries;
    this.log = log;
  }

  async load(): Promise<void> {
    for (const entry of this.entries) {
      try {
        const plugin = await loadPlugin(resolve(this.siteDir, entry));
        refuseTaken(entry, plugin.info.name, [...this.names]);
        this.loaded.push(plugin);
        this.names.set(entry, plugin.info.name);
      } catch (err) {
        this.notLoaded(entry, err);
      }
    }
  }

  /** Tell the site which content is a plugin's, which AI agents only see if the owner allows it. */
  register(broker: Broker): void {
    for (const [entry, name] of [...this.names]) {
      const at = this.loaded.findIndex((plugin) => plugin.info.name === name);
      try {
        refuseTaken(entry, name, addedInAdmin(broker));
        broker.pluginKinds.set(pluginTypes(this.loaded.slice(at, at + 1)));
      } catch (err) {
        this.notLoaded(entry, err);
        this.names.delete(entry);
        this.loaded.splice(at, 1);
      }
    }
  }

  /** Use changes to the folders as they're saved. Gives back what stops it. */
  watch(site: {
    broker: Broker;
    pluginVersions: SitePlugins;
    renderer: Renderer;
    tell: (change: FolderChange) => void;
  }): () => void {
    return watchPlugins(
      this.entries.map((entry) => ({ entry, dir: resolve(this.siteDir, entry) })),
      {
        loaded: (entry, plugin) => {
          const { name } = plugin.info;
          refuseTaken(entry, name, [...this.names, ...addedInAdmin(site.broker)]);
          const kind = site.pluginVersions.reload(plugin, this.names.get(entry));
          this.names.set(entry, name);
          this.problems.delete(entry);
          site.renderer.kept.purge(["*"]);
          return kind;
        },
        failed: (entry, problem) => this.problems.set(entry, problem),
        tell: site.tell,
        log: this.log,
      },
    );
  }

  private notLoaded(entry: string, err: unknown): void {
    this.problems.set(entry, publicMessage(err, this.log, "Plugin not loaded"));
    if (isContentFlurryError(err))
      this.log.error("Plugin not loaded", { plugin: entry, ...errorFields(err) });
  }
}

/** Where a plugin is from, and its name. */
type Named = readonly [from: string, name: string];

/** A plugin's name says whose data, events and approvals are whose, so the first to have it keeps it. */
function refuseTaken(entry: string, name: string, others: readonly Named[]): void {
  const other = others.find(([from, taken]) => taken === name && from !== entry)?.[0];
  if (other) throw new ContentFlurryError("CF-PLG015", { dir: entry, name, other });
}

/** Only a plugin added in the admin has a base; a new version of a folder's plugin doesn't. */
const addedInAdmin = (broker: Broker): Named[] =>
  broker.extensions.allActive("plugin").flatMap((v) => {
    const from = v.source
      ? `${v.source.package} from npm`
      : "a plugin that comes with ContentFlurry";
    return v.base ? [[from, v.name] as const] : [];
  });
