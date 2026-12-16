import { type FSWatcher, watch } from "node:fs";
import { errorFields, isContentFlurryError, type Logger } from "@contentflurry/core";
import { type LoadedPlugin, loadPlugin } from "@contentflurry/plugins";
import { sameFiles } from "./extensions/merge.ts";

/** What happened when a plugin's files were saved. */
export type PluginChange =
  | { kind: "used"; name: string }
  /** It needs the owner's approval, or is turned off. */
  | { kind: "waiting"; name: string }
  /** A version chosen in the admin is in use instead of the folder. */
  | { kind: "version"; name: string }
  | { kind: "problem"; entry: string; message: string; fix: string };

/** Several files saved together, or one file saved in steps, count as one change. */
const settleMs = 80;

/**
 * Loads a plugin folder again when its files change. A version that doesn't load changes nothing:
 * the one before it keeps running.
 */
export function watchPlugins(
  folders: readonly { entry: string; dir: string }[],
  on: {
    loaded: (entry: string, plugin: LoadedPlugin) => "used" | "version" | "waiting";
    failed: (entry: string, problem: string) => void;
    tell: (change: PluginChange) => void;
    log: Logger;
  },
): () => void {
  const stops = folders.map(({ entry, dir }) => {
    let last: Record<string, string> | undefined;
    let timer: NodeJS.Timeout | undefined;
    let stopped = false;
    let turn = 0;
    const load = async () => {
      const mine = ++turn;
      try {
        const plugin = await loadPlugin(dir);
        // Saved again meanwhile, or nothing in the plugin itself changed (its tests did).
        if (stopped || mine !== turn || (last && sameFiles(last, plugin.sources))) return;
        const kind = on.loaded(entry, plugin);
        last = plugin.sources;
        on.tell({ kind, name: plugin.info.name });
      } catch (err) {
        if (stopped || mine !== turn) return;
        last = undefined;
        const known = isContentFlurryError(err);
        const message = known ? err.message : "Something went wrong while loading it.";
        if (!known) on.log.error("Plugin not loaded", { plugin: entry, ...errorFields(err) });
        on.failed(entry, message);
        on.tell({
          kind: "problem",
          entry,
          message,
          fix: known ? err.fix : "The details are in this log.",
        });
      }
    };
    let watcher: FSWatcher | undefined;
    try {
      watcher = watch(dir, { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => void load(), settleMs).unref();
      });
      watcher.on("error", (err) =>
        on.log.warn("Plugin folder not watched", { ...errorFields(err) }),
      );
      watcher.unref();
    } catch (err) {
      on.log.warn("Plugin folder not watched", { plugin: entry, ...errorFields(err) });
    }
    return () => {
      stopped = true;
      clearTimeout(timer);
      watcher?.close();
    };
  });
  return () => {
    for (const stop of stops) stop();
  };
}
