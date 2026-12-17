import { type FSWatcher, watch } from "node:fs";
import { errorFields, isContentFlurryError, type Logger } from "@contentflurry/core";
import { type LoadedPlugin, loadPlugin } from "@contentflurry/plugins";
import { sameFiles } from "./extensions/merge.ts";

/** What happened when a plugin's files, or the theme's, were saved. */
export type FolderChange =
  | { kind: "used"; name: string }
  /** It needs the owner's approval, or is turned off. */
  | { kind: "waiting"; name: string }
  /** A version chosen in the admin is in use instead of the folder. */
  | { kind: "version"; name: string }
  | { kind: "theme" }
  /** A theme chosen in the admin shows instead of the folder. */
  | { kind: "themeVersion" }
  | { kind: "problem"; entry: string; message: string; fix: string };

/** Several files saved together, or one file saved in steps, count as one change. */
const settleMs = 80;

/** Runs `changed` after files in a folder are saved, until it's stopped. */
function watchFolder(dir: string, changed: () => void, log: Logger): () => void {
  let timer: NodeJS.Timeout | undefined;
  let watcher: FSWatcher | undefined;
  const cant = (err: unknown) => log.warn("Folder not watched", { dir, ...errorFields(err) });
  try {
    watcher = watch(dir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(changed, settleMs).unref();
    });
    watcher.on("error", cant);
    watcher.unref();
  } catch (err) {
    cant(err);
  }
  return () => {
    clearTimeout(timer);
    watcher?.close();
  };
}

/** What to tell whoever is working on it. Something nobody expected goes to the log as well. */
const problemIn = (entry: string, err: unknown, log: Logger): FolderChange => {
  const known = isContentFlurryError(err);
  if (!known) log.error("Not loaded", { folder: entry, ...errorFields(err) });
  return {
    kind: "problem",
    entry,
    message: known ? err.message : "Something went wrong while loading it.",
    fix: known ? err.fix : "The details are in this log.",
  };
};

/** Shows the theme folder again when its files change. One that doesn't compile changes nothing. */
export const watchTheme = (
  { entry, dir }: { entry: string; dir: string },
  on: { reload: () => "theme" | "themeVersion"; tell: (change: FolderChange) => void; log: Logger },
): (() => void) =>
  watchFolder(
    dir,
    () => {
      try {
        on.tell({ kind: on.reload() });
      } catch (err) {
        on.tell(problemIn(entry, err, on.log));
      }
    },
    on.log,
  );

/**
 * Loads a plugin folder again when its files change. A version that doesn't load changes nothing:
 * the one before it keeps running.
 */
export function watchPlugins(
  folders: readonly { entry: string; dir: string }[],
  on: {
    loaded: (entry: string, plugin: LoadedPlugin) => "used" | "version" | "waiting";
    failed: (entry: string, problem: string) => void;
    tell: (change: FolderChange) => void;
    log: Logger;
  },
): () => void {
  const stops = folders.map(({ entry, dir }) => {
    let last: Record<string, string> | undefined;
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
        const problem = problemIn(entry, err, on.log);
        if (problem.kind === "problem") on.failed(entry, problem.message);
        on.tell(problem);
      }
    };
    const stop = watchFolder(dir, () => void load(), on.log);
    return () => {
      stopped = true;
      stop();
    };
  });
  return () => {
    for (const stop of stops) stop();
  };
}
