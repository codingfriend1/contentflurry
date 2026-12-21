import { ContentFlurryError, designCss, parseThemeOptions } from "@contentflurry/core";

type Files = Record<string, string>;
type Json = Record<string, unknown>;

const jsonOf = (files: Files): Json => {
  try {
    const value: unknown = JSON.parse(files["theme.json"] ?? "{}");
    return value && typeof value === "object" ? (value as Json) : {};
  } catch (err) {
    throw new ContentFlurryError("CF-THM012", { reason: (err as Error).message });
  }
};

/** The theme this one builds on (`"extends": "starter"` in its theme.json), or null. */
export const extendsTheme = (files: Files): string | null => {
  const name = jsonOf(files).extends;
  return typeof name === "string" && name ? name : null;
};

/** `components/Shell.tsx` as `components/Shell.original.tsx`. */
const originalName = (path: string) => path.replace(/\.(?=\w+$)/, ".original.");

/** The CSS for the colors and fonts a theme.json starts with. A mistake in it is reported when it's compiled. */
function startingLook(own: Files): string {
  const options = Object.entries((jsonOf(own).options ?? {}) as Json).filter(([, o]) => o !== null);
  try {
    return designCss(
      {},
      parseThemeOptions(JSON.stringify({ options: Object.fromEntries(options) })),
    );
  } catch {
    return "";
  }
}

/**
 * A theme made of another one and the files that differ (D-174):
 * - A file with the same path takes the place of the other's, for everything that imports it. It can
 *   import the one it replaces as `./Shell.original.tsx`.
 * - Styles go after the other's, so a rule here wins. In between are the colors and fonts that this
 *   theme.json starts with, which the other's styles don't know.
 * - In theme.json, what's here wins, one setting, block or place at a time. `null` takes one away.
 *
 * What comes out is a whole theme, so nothing after this has to know.
 */
export function extendTheme(base: Files, own: Files): Files {
  const files = { ...base, ...own };
  const code = Object.values(own).join("\n");
  for (const [path, text] of Object.entries(base)) {
    const name = originalName(path);
    const stem = name.slice(name.lastIndexOf("/") + 1).replace(/\.\w+$/, "");
    if (/\.[jt]sx?$/.test(path) && path in own && code.includes(stem)) files[name] = text;
  }
  files["styles.css"] = [base["styles.css"], startingLook(own), own["styles.css"]]
    .filter(Boolean)
    .join("\n");
  const [theirs, { extends: _, ...mine }] = [jsonOf(base), jsonOf(own)];
  const parts = (name: string) => {
    const both = { ...(theirs[name] as Json), ...(mine[name] as Json) };
    return Object.fromEntries(Object.entries(both).filter(([, v]) => v !== null));
  };
  files["theme.json"] = JSON.stringify(
    {
      ...theirs,
      // Its own versions are about its own changes.
      ...(mine.version ? { releases: [] } : {}),
      ...mine,
      options: parts("options"),
      blocks: parts("blocks"),
      places: parts("places"),
    },
    null,
    2,
  );
  return files;
}
