import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import {
  parseThemeBlocks,
  parseThemeId,
  parseThemeOptions,
  parseThemeRecommends,
  type ThemeBlock,
  type ThemeOption,
  type ThemePlace,
  type ThemeRecommendations,
  themePlaces,
} from "@contentflurry/core";
import { compileModule } from "./compile.ts";
import { focusCss } from "./image-focus.ts";
import { type InteractiveParts, interactiveFiles } from "./interactive.ts";
import { noteCss } from "./notes.ts";

/** What core adds to every theme's styles. */
export const addedCss = focusCss + noteCss;

/** A theme that's read and compiled, ready to draw with. */
export interface LoadedTheme {
  modules: Record<string, string>;
  css: string;
  /** Settings the theme offers the owner, from its theme.json. */
  options: Record<string, ThemeOption>;
  /** The theme's own name for keeping its settings apart (theme.json `id`, else "site"). */
  id: string;
  /** Content types and plugins the theme suggests to the owner (theme.json `recommends`). */
  recommends: ThemeRecommendations;
  /** Blocks of its own that people can put in the text of a page. */
  blocks: ThemeBlock[];
  /** Where plugins can show in it. */
  places: ThemePlace[];
  /** Whether it shows comments, so the owner hears about it when it doesn't. */
  comments: boolean;
  mostRead: boolean;
  /** Web fonts the theme ships in its `fonts/` folder, by file name. */
  fonts: Record<string, Buffer>;
  /** What the browser loads for its interactive parts, by file name, and the file of each part. */
  interactive: InteractiveParts;
}

/** The largest web font a theme can bring. */
export const maxFontBytes = 512 * 1024;

const require = createRequire(import.meta.url);

/** Limits on theme source an agent can propose; a real theme is far smaller. */
export const themeSourceLimits = { files: 200, bytes: 1024 * 1024 } as const;

/** A folder's text files that `allowed` says yes to, by relative path. */
export function readSources(
  dir: string,
  allowed: (path: string) => boolean,
): Record<string, string> {
  const sources: Record<string, string> = {};
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(full);
        continue;
      }
      const rel = relative(dir, full).split(sep).join("/");
      if (allowed(rel)) sources[rel] = readFileSync(full, "utf8");
    }
  };
  walk(dir);
  return sources;
}

/** The editable text files of a theme folder (code and styles, not fonts or tests). */
export const readThemeSources = (dir: string) => readSources(dir, isThemeSource);

/** Whether a path may be part of a theme's source. Anything else is ignored or refused. */
export function isThemeSource(path: string): boolean {
  return (
    /^(?:[\w-]+\/)*[\w.-]+\.(?:tsx?|jsx?|css|json)$/.test(path) &&
    !path.split("/").includes("..") &&
    !/\.test\./.test(path) &&
    (!path.endsWith(".css") || path === "styles.css") &&
    (!path.endsWith(".json") || path === "theme.json")
  );
}

/** The web fonts in a theme folder's `fonts/`. Fonts aren't editable by agents; they come from the folder. */
export function readThemeFonts(dir: string): Record<string, Buffer> {
  const fonts: Record<string, Buffer> = {};
  const fontDir = join(dir, "fonts");
  if (!existsSync(fontDir)) return fonts;
  for (const name of readdirSync(fontDir)) {
    if (!/^[\w.-]+\.woff2$/.test(name)) continue;
    const bytes = readFileSync(join(fontDir, name));
    if (bytes.byteLength <= maxFontBytes) fonts[name] = bytes;
  }
  return fonts;
}

/** Compile theme source. Runs in trusted core code; the result is handed to the sandbox. */
export function compileTheme(
  sources: Record<string, string>,
  fonts: Record<string, Buffer> = {},
): LoadedTheme {
  const modules: Record<string, string> = {};
  let css = "";
  const options = parseThemeOptions(sources["theme.json"]);
  const id = parseThemeId(sources["theme.json"]);
  const recommends = parseThemeRecommends(sources["theme.json"]);
  for (const [rel, text] of Object.entries(sources)) {
    if (!isThemeSource(rel)) continue;
    if (rel === "theme.json") continue;
    if (rel === "styles.css") css = text;
    else modules[`theme:${rel}`] = compileModule(text, rel);
  }
  if (!modules["theme:index.tsx"]) throw new Error("The theme has no index.tsx");
  const shared = (name: string, files: string[]) => {
    const folder = join(dirname(require.resolve(`${name}/package.json`)), "src");
    const file = files.find((f) => existsSync(join(folder, f))) as string;
    return compileModule(readFileSync(join(folder, file), "utf8"), file);
  };
  modules["@contentflurry/theme-sdk"] = shared("@contentflurry/theme-sdk", ["index.tsx"]);
  // The package on npm has this one compiled already.
  modules["@contentflurry/schema/video"] = shared("@contentflurry/schema", [
    "video.ts",
    "video.js",
  ]);
  modules["@contentflurry/schema/code"] = shared("@contentflurry/schema", ["code.ts", "code.js"]);
  modules["@contentflurry/collections/client"] = shared("@contentflurry/collections", [
    "query/client.ts",
    "query/client.js",
  ]);
  modules["@contentflurry/schema/content"] = shared("@contentflurry/schema", [
    "content.ts",
    "content.js",
  ]);
  modules["@contentflurry/schema/insights"] = shared("@contentflurry/schema", [
    "insights.ts",
    "insights.js",
  ]);
  modules["@contentflurry/collections/formats"] = shared("@contentflurry/collections", [
    "formats/formats.ts",
    "formats/formats.js",
  ]);
  const says = (what: RegExp) =>
    Object.entries(sources).some(([file, text]) => /\.[jt]sx?$/.test(file) && what.test(text));
  return {
    modules,
    css: css + addedCss,
    fonts,
    options,
    id,
    recommends,
    blocks: parseThemeBlocks(sources["theme.json"]),
    places: themePlaces(sources),
    comments: says(
      /<Comments\b|\bcommentsOf\(|\.comments\b|\bcomments:\s*true|\brelated\(\s*["']comments["']/,
    ),
    mostRead: says(/\binsights\.(?:reads|views)["']\s*:\s*-1/),
    interactive: interactiveFiles("theme", modules, css),
  };
}

/** Read and compile a theme folder. */
export function loadTheme(dir: string): LoadedTheme {
  return compileTheme(readThemeSources(dir), readThemeFonts(dir));
}
