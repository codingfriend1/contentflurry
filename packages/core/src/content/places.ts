/** A place in a theme where plugins can show. */
export interface ThemePlace {
  id: string;
  label: string;
}

/**
 * The places themes share, in the order a visitor meets them. A plugin that starts in one of these
 * finds it in any theme that has it, so switching themes keeps it where it was.
 */
export const sharedPlaces: readonly ThemePlace[] = [
  { id: "top", label: "Top of every page" },
  { id: "article.start", label: "Start of every article" },
  { id: "article.end", label: "End of every article" },
  { id: "footer", label: "Bottom of every page" },
];

/** In the text of a page, where whoever writes it put the piece (D-124). No theme has to provide it. */
export const inTheText = "content";

export const placeId = /^[a-z][a-z0-9.-]{0,39}$/;
const maxPlaces = 20;

/** A place's name in words, also when only a plugin knows it. */
export const placeLabel = (id: string, places: readonly ThemePlace[] = []): string =>
  [...places, ...sharedPlaces, { id: inTheText, label: "In a text, where it's put" }].find(
    (p) => p.id === id,
  )?.label ?? id.replace(/[.-]+/g, " ").replace(/^./, (c) => c.toUpperCase());

/**
 * The places a theme has, read from its `<Slot name="…">`s, so the list can't promise one that isn't
 * there. `theme.json` can name its own under `places`, such as `{ "sidebar": "Beside every article" }`.
 */
export function themePlaces(sources: Record<string, string>): ThemePlace[] {
  let named: Record<string, unknown> = {};
  try {
    named = (JSON.parse(sources["theme.json"] ?? "") as { places?: typeof named })?.places ?? {};
  } catch {
    // Its other settings say so already.
  }
  const found = new Set<string>();
  for (const [path, text] of Object.entries(sources))
    if (/\.[jt]sx$/.test(path))
      for (const m of text
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .matchAll(/<Slot\b[^>]*?\bname=(?:\{\s*)?["'`]([^"'`]+)["'`]/g))
        if (placeId.test(m[1] ?? "") && m[1] !== inTheText) found.add(m[1] as string);
  const order = (id: string) => {
    const at = sharedPlaces.findIndex((p) => p.id === id);
    return at < 0 ? sharedPlaces.length : at;
  };
  return [...found]
    .sort((a, b) => order(a) - order(b))
    .slice(0, maxPlaces)
    .map((id) => {
      const own = Object.hasOwn(named, id) ? named[id] : null;
      const text = typeof own === "string" ? own.trim().slice(0, 60) : "";
      return { id, label: text || placeLabel(id) };
    });
}
