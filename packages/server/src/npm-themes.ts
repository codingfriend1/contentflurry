import { ContentFlurryError, type NpmTheme } from "@contentflurry/core";
import { isThemeSource, maxFontBytes } from "@contentflurry/render";
import { fetchPackage, themePackage } from "./npm.ts";

const maxFonts = 12;

/** Fetches the newest version of a theme from npm. Only its source and its web fonts are kept. */
export async function fetchTheme(name: string, ask: typeof fetch): Promise<NpmTheme> {
  const cant = (reason: string) => new ContentFlurryError("CF-THM009", { name, reason });
  const found = await fetchPackage(name, ask, themePackage);
  const files: Record<string, string> = {};
  const fonts: Record<string, string> = {};
  for (const [path, bytes] of found.files) {
    if (path.includes("node_modules/")) continue;
    if (isThemeSource(path)) files[path] = bytes.toString("utf8");
    const font = /^fonts\/([\w.-]+\.woff2)$/.exec(path)?.[1];
    if (!font) continue;
    if (bytes.toString("latin1", 0, 4) !== "wOF2") throw cant(`its font ${font} isn't a font`);
    if (bytes.byteLength > maxFontBytes) throw cant(`its font ${font} is larger than 512 KB`);
    fonts[font] = bytes.toString("base64");
  }
  if (Object.keys(fonts).length > maxFonts) throw cant(`it has more than ${maxFonts} fonts`);
  if (!files["index.tsx"] || !files["theme.json"])
    throw cant(
      `it isn't a ContentFlurry theme, because it has no ${files["index.tsx"] ? "theme.json" : "index.tsx"}`,
    );
  const about = { ...found.about, description: found.description };
  return { package: name, version: found.version, files, fonts, about };
}
