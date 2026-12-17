import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ContentFlurryError, loadConfig, parseThemeAbout } from "@contentflurry/core";
import { extendsTheme, isThemeSource, readThemeSources } from "@contentflurry/render";
import { themeDir } from "@contentflurry/server";
import { t } from "./messages.ts";
import { configName, editorSettings } from "./site-files.ts";

type Out = (line: string) => void;

/** The themes to build on, by the name `extends` has in theme.json. */
const bases = ["starter", "editorial"];
const baseFolder = (site: string, name: string) => themeDir(site, `@contentflurry/theme-${name}`);

const startingStyles = `/* Your own styles. They come after the theme's, so a rule here wins.
   Guide: https://contentflurry.com/guides/build-a-theme */
`;

/** The config with another theme, or null when it isn't written in the usual way. */
export function withTheme(config: string, entry: string): string | null {
  const line = /^([^\S\n]*theme:\s*)(["'])[^"'\n]*\2/gm;
  if ([...config.matchAll(line)].length !== 1) return null;
  return config.replace(line, (_, start: string) => `${start}${JSON.stringify(entry)}`);
}

/** A theme folder that starts as another theme, with nothing in it yet but a place for changes. */
export function newTheme(siteDir: string, base: string, out: Out): void {
  if (!bases.includes(base))
    throw new ContentFlurryError("CF-THM013", { name: base, names: bases.join(", ") });
  const site = resolve(siteDir);
  const config = join(site, configName);
  if (!existsSync(config)) throw new ContentFlurryError("CF-CFG001", { dir: site });
  const dir = join(site, "theme");
  if (existsSync(dir)) throw new ContentFlurryError("CF-CLI005", { dir: "theme" });
  mkdirSync(dir);
  writeFileSync(join(dir, "theme.json"), `${JSON.stringify({ extends: base }, null, 2)}\n`);
  writeFileSync(join(dir, "styles.css"), startingStyles);
  editorSettings(site);
  const changed = withTheme(readFileSync(config, "utf8"), "./theme");
  if (changed) writeFileSync(config, changed);
  out(
    t("themeMade", {
      base: nameOf(readThemeSources(baseFolder(site, base)), base),
      added: changed ? t("themeAdded") : t("themeAddYourself"),
    }),
  );
}

const nameOf = (files: Record<string, string>, id: string) =>
  parseThemeAbout(files["theme.json"]).name ?? id.replace(/^./, (c) => c.toUpperCase());

/** Puts one file of the theme this one builds on in the theme folder, to change it there. */
export async function copyThemeFile(siteDir: string, file: string, out: Out): Promise<void> {
  const site = resolve(siteDir);
  const { theme } = await loadConfig(site);
  const own = theme.startsWith(".") ? readThemeSources(themeDir(site, theme)) : {};
  const name = extendsTheme(own);
  if (!name || !bases.includes(name)) throw new ContentFlurryError("CF-THM014");
  const base = readThemeSources(baseFolder(site, name));
  const called = nameOf(base, name);
  // These two are added to, not replaced.
  const files = Object.keys(base).filter((f) => f !== "styles.css" && f !== "theme.json");
  if (!file) {
    out(t("themeFiles", { base: called }));
    for (const f of files.sort()) out(f in own ? t("themeFileYours", { file: f }) : `  ${f}`);
    return;
  }
  const path = file.replace(/^\.?\//, "");
  const text = base[path];
  if (text === undefined || !files.includes(path) || !isThemeSource(path))
    throw new ContentFlurryError("CF-THM015", { name: called, file });
  const to = join(themeDir(site, theme), path);
  if (existsSync(to)) throw new ContentFlurryError("CF-CLI005", { dir: `${theme}/${path}` });
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, text);
  out(t("themeCopied", { file: `${theme.replace(/^\.\//, "")}/${path}`, base: called }));
}
