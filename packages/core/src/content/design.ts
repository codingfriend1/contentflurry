import type { Data } from "../data/broker/types.ts";
import { placeLabel } from "./places.ts";

// Turns the published `design` settings into CSS variables. Core writes this CSS, not the theme,
// and only from validated values, so a setting can't inject other CSS.

const fontStacks: Record<string, string> = {
  "System sans-serif":
    'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  Georgia: 'Georgia, "Times New Roman", serif',
  "Source Serif 4": '"Source Serif 4", Georgia, "Times New Roman", serif',
};

/** Design fields that are colors, and the CSS variable each sets. */
export const designColors: Record<string, string> = {
  accentColor: "--cf-color-accent",
  headingColor: "--cf-color-heading",
  textColor: "--cf-color-text",
  backgroundColor: "--cf-color-background",
  surfaceColor: "--cf-color-surface",
  quoteColor: "--cf-color-quote",
};

const fonts: Record<string, string> = {
  headingFont: "--cf-font-heading",
  articleFont: "--cf-font-article",
  uiFont: "--cf-font-ui",
};

const isColor = (v: unknown): v is string =>
  typeof v === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());

/**
 * CSS for a site's design settings; empty when nothing is set, so the theme's own defaults apply.
 * Once the owner saves the theme's settings (theme.json), the CSS comes from those: a chosen palette,
 * then single colors and fonts. Before that, colors and fonts saved the old way still apply.
 * Invalid values are skipped.
 */
export function designCss(
  design: Data | undefined,
  declared: Record<string, ThemeOption> = {},
): string {
  if (Object.keys(declared).length && design?.options && typeof design.options === "object") {
    const vars = themeOptionVars(declared, design?.options);
    const lines = Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`);
    return lines.length ? `:root {\n${lines.join("\n")}\n}\n` : "";
  }
  const lines: string[] = [];
  for (const [field, variable] of Object.entries(designColors)) {
    const value = design?.[field];
    if (isColor(value)) lines.push(`  ${variable}: ${value.trim()};`);
  }
  for (const [field, variable] of Object.entries(fonts)) {
    const stack = fontStacks[String(design?.[field])];
    if (stack) lines.push(`  ${variable}: ${stack};`);
  }
  return lines.length ? `:root {\n${lines.join("\n")}\n}\n` : "";
}

/** A theme's own color defaults, read from its CSS (`--cf-color-…: #hex`), by design field. */
export function themeColorDefaults(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, variable] of Object.entries(designColors)) {
    const m = new RegExp(`${variable}\\s*:\\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})\\b`).exec(css);
    if (m?.[1]) out[field] = normalizeHex(m[1]);
  }
  return out;
}

/** `#abc` → `#aabbcc`, lower case: the form `<input type="color">` needs. */
export function normalizeHex(hex: string): string {
  const h = hex.trim().toLowerCase();
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h;
}

/** WCAG 2 contrast ratio between two colors, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = normalizeHex(hex);
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(n.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/**
 * A setting a theme offers the owner, declared in the theme's `theme.json` under `options`. The
 * admin draws a control for each kind:
 * - `boolean`: a switch. `choice`: one of a few named values. Layouts read both as `ctx.options`.
 * - `color`: a single color, and `font`: one of the theme's font stacks. Each sets a CSS variable.
 * - `palette`: a whole set of CSS variables picked as one, such as a theme's color sets.
 * - `text`: a line (or, with `multiline`, a few paragraphs) of plain text, such as a footer note.
 * - `number`: a whole or decimal number between `min` and `max`, such as how many posts to list.
 * - `select`: one of many named values, as a dropdown. `multiselect`: any number of them.
 * - `image`: an image from the media library; layouts get its id and call `ctx.media(id)`.
 */
export type ThemeOption = { label: string; help?: string } & (
  | { type: "boolean"; default: boolean }
  | { type: "choice"; choices: Record<string, string>; default: string }
  | { type: "color"; cssVar: string; default: string; contrastWith?: string }
  | { type: "font"; cssVar: string; choices: Record<string, string>; default: string }
  | {
      type: "palette";
      choices: Record<string, { name: string; vars: Record<string, string> }>;
      default: string;
    }
  | { type: "text"; default: string; maxLength: number; multiline?: boolean; placeholder?: string }
  | { type: "number"; default: number; min?: number; max?: number; step?: number }
  | { type: "select"; choices: Record<string, string>; default: string }
  | { type: "multiselect"; choices: Record<string, string>; default: string[] }
  | { type: "image"; default: "" }
);

/** A setting's value as layouts see it in `ctx.options`. */
export type ThemeOptionValue = string | number | boolean | string[];

const mediaId = /^[A-Za-z0-9_-]{1,80}$/;

const optionKey = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const cssVarName = /^--[a-z][a-z0-9-]{0,40}$/;
const shortText = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined;
const isFontStack = (v: unknown): v is string =>
  typeof v === "string" && /^[\w\s",'.-]+$/.test(v) && v.length <= 200;
const cssValue = (v: unknown): string | undefined =>
  isColor(v) ? normalizeHex(v) : isFontStack(v) ? v : undefined;
const entries = (v: unknown, max: number) =>
  v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).slice(0, max) : [];

/** The options a theme's `theme.json` declares. Anything malformed is left out, never thrown. */
export function parseThemeOptions(json: string | undefined): Record<string, ThemeOption> {
  if (!json) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  const out: Record<string, ThemeOption> = {};
  for (const [key, value] of entries((raw as { options?: unknown })?.options, 30)) {
    const o = value as Record<string, unknown>;
    const label = shortText(o?.label, 80);
    if (!optionKey.test(key) || !label) continue;
    const base = {
      label,
      ...(shortText(o.help, 200) ? { help: shortText(o.help, 200) as string } : {}),
    };
    const pickDefault = (ids: string[]) =>
      typeof o.default === "string" && ids.includes(o.default) ? o.default : (ids[0] as string);
    const namedChoices = (max: number) => {
      const choices: Record<string, string> = {};
      for (const [id, name] of entries(o.choices, max)) {
        const n = shortText(name, 60);
        if (optionKey.test(id) && n) choices[id] = n;
      }
      return choices;
    };
    if (o.type === "boolean") {
      out[key] = { ...base, type: "boolean", default: o.default === true };
    } else if (o.type === "choice") {
      const choices: Record<string, string> = {};
      for (const [id, name] of entries(o.choices, 8)) {
        const n = shortText(name, 40);
        if (optionKey.test(id) && n) choices[id] = n;
      }
      const ids = Object.keys(choices);
      if (ids.length >= 2)
        out[key] = { ...base, type: "choice", choices, default: pickDefault(ids) };
    } else if (o.type === "color") {
      if (typeof o.cssVar !== "string" || !cssVarName.test(o.cssVar) || !isColor(o.default))
        continue;
      out[key] = {
        ...base,
        type: "color",
        cssVar: o.cssVar,
        default: normalizeHex(o.default),
        ...(typeof o.contrastWith === "string" && optionKey.test(o.contrastWith)
          ? { contrastWith: o.contrastWith }
          : {}),
      };
    } else if (o.type === "font") {
      if (typeof o.cssVar !== "string" || !cssVarName.test(o.cssVar)) continue;
      const choices: Record<string, string> = {};
      for (const [name, stack] of entries(o.choices, 12)) {
        const n = shortText(name, 40);
        if (n && isFontStack(stack)) choices[n] = stack;
      }
      const ids = Object.keys(choices);
      if (ids.length >= 2)
        out[key] = { ...base, type: "font", cssVar: o.cssVar, choices, default: pickDefault(ids) };
    } else if (o.type === "text") {
      const maxLength =
        typeof o.maxLength === "number" && o.maxLength >= 1
          ? Math.min(Math.floor(o.maxLength), 2000)
          : 200;
      const placeholder = shortText(o.placeholder, 80);
      out[key] = {
        ...base,
        type: "text",
        default: typeof o.default === "string" ? o.default.slice(0, maxLength) : "",
        maxLength,
        ...(o.multiline === true ? { multiline: true } : {}),
        ...(placeholder ? { placeholder } : {}),
      };
    } else if (o.type === "number") {
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
      const [min, max, step] = [num(o.min), num(o.max), num(o.step)];
      if (min !== undefined && max !== undefined && min > max) continue;
      const option = {
        ...base,
        type: "number" as const,
        default: 0,
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        ...(step !== undefined && step > 0 ? { step } : {}),
      };
      option.default = clampNumber(option, num(o.default) ?? min ?? 0);
      out[key] = option;
    } else if (o.type === "select") {
      const choices = namedChoices(50);
      const ids = Object.keys(choices);
      if (ids.length >= 2)
        out[key] = { ...base, type: "select", choices, default: pickDefault(ids) };
    } else if (o.type === "multiselect") {
      const choices = namedChoices(50);
      if (!Object.keys(choices).length) continue;
      out[key] = {
        ...base,
        type: "multiselect",
        choices,
        default: pickMany(choices, o.default),
      };
    } else if (o.type === "image") {
      out[key] = { ...base, type: "image", default: "" };
    } else if (o.type === "palette") {
      const choices: Record<string, { name: string; vars: Record<string, string> }> = {};
      for (const [id, choice] of entries(o.choices, 8)) {
        const c = choice as { name?: unknown; vars?: unknown };
        const name = shortText(c?.name, 40);
        if (!optionKey.test(id) || !name) continue;
        const vars: Record<string, string> = {};
        for (const [v, val] of entries(c.vars, 40)) {
          const ok = cssValue(val);
          if (cssVarName.test(v) && ok) vars[v] = ok;
        }
        choices[id] = { name, vars };
      }
      const ids = Object.keys(choices);
      if (ids.length >= 2)
        out[key] = { ...base, type: "palette", choices, default: pickDefault(ids) };
    }
  }
  return out;
}

/** The value of each declared option: the owner's saved one when it's valid, else the theme's default. */
export function resolveThemeOptions(
  declared: Record<string, ThemeOption>,
  saved: unknown,
): Record<string, ThemeOptionValue> {
  const values = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  const out: Record<string, ThemeOptionValue> = {};
  for (const [key, o] of Object.entries(declared)) {
    const v = values[key];
    switch (o.type) {
      case "boolean":
        out[key] = typeof v === "boolean" ? v : o.default;
        break;
      case "color":
        out[key] = isColor(v) ? normalizeHex(v) : o.default;
        break;
      case "text":
        out[key] = typeof v === "string" ? v.slice(0, o.maxLength) : o.default;
        break;
      case "number": {
        const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
        out[key] = Number.isFinite(n) ? clampNumber(o, n) : o.default;
        break;
      }
      case "multiselect":
        out[key] = Array.isArray(v) ? pickMany(o.choices, v) : o.default;
        break;
      case "image":
        out[key] = typeof v === "string" && (v === "" || mediaId.test(v)) ? v : o.default;
        break;
      default:
        out[key] = typeof v === "string" && Object.hasOwn(o.choices, v) ? v : o.default;
    }
  }
  return out;
}

function clampNumber(o: { min?: number; max?: number; step?: number }, n: number): number {
  let v = n;
  if (o.step) v = (o.min ?? 0) + Math.round((v - (o.min ?? 0)) / o.step) * o.step;
  if (o.min !== undefined) v = Math.max(o.min, v);
  if (o.max !== undefined) v = Math.min(o.max, v);
  return Number(v.toFixed(6));
}

/** The declared choices among `v`, each once, in the theme's order. */
function pickMany(choices: Record<string, string>, v: unknown): string[] {
  const wanted = new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  return Object.keys(choices).filter((id) => wanted.has(id));
}

/** The CSS variables the options set: the chosen palette first, then single colors and fonts. */
export function themeOptionVars(
  declared: Record<string, ThemeOption>,
  saved: unknown,
): Record<string, string> {
  const values = resolveThemeOptions(declared, saved);
  const vars: Record<string, string> = {};
  for (const [key, o] of Object.entries(declared))
    if (o.type === "palette") Object.assign(vars, o.choices[String(values[key])]?.vars);
  for (const [key, o] of Object.entries(declared)) {
    if (o.type === "color") vars[o.cssVar] = String(values[key]);
    else if (o.type === "font") vars[o.cssVar] = o.choices[String(values[key])] as string;
  }
  return vars;
}

/**
 * Which theme a theme.json belongs to, for keeping each theme's settings apart: its `id`, or
 * "site" for a theme that doesn't name itself (such as a site's own theme).
 */
/** Something a theme works best with. It is only ever suggested to the owner, never added. */
export interface ThemeRecommendation {
  id: string;
  label: string;
  why: string;
}
export interface ThemeRecommendations {
  types: ThemeRecommendation[];
  plugins: ThemeRecommendation[];
}

const recommendId = /^[a-z][a-z0-9-]{0,59}$/;

/**
 * The content types and plugins a theme's `theme.json` recommends under `recommends`. A theme can't
 * add types or install plugins itself (D-054): the admin shows these, and the owner decides.
 */
export function parseThemeRecommends(json: string | undefined): ThemeRecommendations {
  let raw: unknown;
  try {
    raw = (JSON.parse(json ?? "") as { recommends?: unknown })?.recommends;
  } catch {
    return { types: [], plugins: [] };
  }
  const list = (v: unknown): ThemeRecommendation[] =>
    (Array.isArray(v) ? v : []).slice(0, 10).flatMap((item) => {
      const o = item as Record<string, unknown>;
      const id = typeof o?.id === "string" && recommendId.test(o.id) ? o.id : undefined;
      const label = shortText(o?.label, 60) ?? id;
      return id && label ? [{ id, label, why: shortText(o?.why, 160) ?? "" }] : [];
    });
  const r = raw as { types?: unknown; plugins?: unknown } | undefined;
  return { types: list(r?.types), plugins: list(r?.plugins) };
}

/** What a theme's own block can start out with. */
const blockParts = ["heading", "text", "list", "button"] as const;

/** A block a theme brings, made of ordinary ones (D-136). */
export interface ThemeBlock {
  name: string;
  label: string;
  hint: string;
  /** What's in a new one, to type over. */
  start: (typeof blockParts)[number][];
}

/** Names that already mean something in the text of a page. */
const takenBlocks = new Set(["callout", "banner", "features", "feature", "button", "plugin"]);

/** The blocks a theme's `theme.json` declares under `blocks`. Anything malformed is left out. */
export function parseThemeBlocks(json: string | undefined): ThemeBlock[] {
  let raw: unknown;
  try {
    raw = (JSON.parse(json ?? "") as { blocks?: unknown })?.blocks;
  } catch {
    return [];
  }
  return entries(raw, 20).flatMap(([name, value]) => {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(name) || takenBlocks.has(name)) return [];
    const o = (value ?? {}) as Record<string, unknown>;
    const start = (Array.isArray(o.start) ? o.start : [])
      .filter((part) => blockParts.includes(part))
      .slice(0, 10);
    return [
      {
        name,
        label: shortText(o.label, 40) ?? placeLabel(name),
        hint: shortText(o.hint, 60) ?? "From your theme",
        start: start.length ? start : ["text" as const],
      },
    ];
  });
}

/** One release of a theme, in words its owner understands. */
export interface ThemeRelease {
  version: string;
  changes: string[];
}

const themeVersionName = /^\d{1,4}(\.\d{1,4}){0,2}$/;

/** A theme's `version` and what changed in each, newest first, from its theme.json. */
export function parseThemeReleases(json: string | undefined): {
  version: string | null;
  releases: ThemeRelease[];
} {
  let raw: { version?: unknown; releases?: unknown } | null;
  try {
    raw = JSON.parse(json ?? "") as typeof raw;
  } catch {
    return { version: null, releases: [] };
  }
  return {
    version: versionName(raw?.version),
    releases: releasesIn(raw?.releases).map(({ security: _, ...r }) => r),
  };
}

const versionName = (v: unknown) => (typeof v === "string" && themeVersionName.test(v) ? v : null);

/** A list of releases written by someone else, keeping only what's shaped like one. */
export function releasesIn(list: unknown): (ThemeRelease & { security: boolean })[] {
  return (Array.isArray(list) ? list : []).slice(0, 50).flatMap((r) => {
    const version = versionName((r as ThemeRelease | null)?.version);
    const said = (r as ThemeRelease | null)?.changes;
    const changes = (Array.isArray(said) ? said : [])
      .slice(0, 20)
      .flatMap((x) => shortText(x, 300) ?? []);
    const security = (r as { security?: unknown } | null)?.security === true;
    return version && changes.length ? [{ version, changes, security }] : [];
  });
}

/** Whether version `a` came before `b`; nothing at all came before any version. */
export function olderVersion(a: string | null, b: string | null): boolean {
  if (!a || !b) return !a && Boolean(b);
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

export function parseThemeId(json: string | undefined): string {
  try {
    const id = (JSON.parse(json ?? "") as { id?: unknown })?.id;
    return typeof id === "string" && optionKey.test(id) ? id : "site";
  } catch {
    return "site";
  }
}

/** What a theme calls itself and how it describes itself, from its theme.json. */
export function parseThemeAbout(json: string | undefined): {
  name: string | null;
  description: string | null;
} {
  try {
    const raw = JSON.parse(json ?? "") as { name?: unknown; description?: unknown } | null;
    return {
      name: shortText(raw?.name, 60) ?? null,
      description: shortText(raw?.description, 300) ?? null,
    };
  } catch {
    return { name: null, description: null };
  }
}

/**
 * The settings saved for one theme. Each theme keeps its own under `themeSettings`, so switching
 * away and back restores them. Settings saved before that (one shared `options`) still apply until
 * the owner saves this theme's settings.
 */
export function themeSettingsFor(design: Data | undefined, themeId: string): unknown {
  const all = design?.themeSettings;
  if (all && typeof all === "object" && !Array.isArray(all)) {
    const mine = (all as Record<string, unknown>)[themeId];
    if (mine && typeof mine === "object") return mine;
    return {};
  }
  return design?.options;
}

/** The theme ids that have settings saved. */
export function themesWithSettings(design: Data | undefined): string[] {
  const all = design?.themeSettings;
  return all && typeof all === "object" && !Array.isArray(all) ? Object.keys(all) : [];
}
