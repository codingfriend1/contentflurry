import { z } from "zod";
import type { Data } from "../data/broker/types.ts";
import { plainIssue } from "../errors/did-you-mean.ts";
import { placeLabel } from "./places.ts";
import {
  type SettingField,
  type SettingValue,
  settingField,
  settingName,
  settingValue,
} from "./settings.ts";

// Turns the published `design` settings into CSS variables. Core writes this CSS, not the theme,
// and only from validated values, so a setting can't inject other CSS.

const isColor = (v: unknown): v is string =>
  typeof v === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());

/**
 * CSS for the settings saved for a theme (theme.json): a chosen palette, then single colors and fonts.
 * Empty when nothing is saved, so the theme's own styles apply. Invalid values are skipped.
 */
export function designCss(saved: unknown, declared: Record<string, ThemeOption>): string {
  if (!saved) return "";
  const lines = Object.entries(themeOptionVars(declared, saved)).map(([k, v]) => `  ${k}: ${v};`);
  return lines.length ? `:root {\n${lines.join("\n")}\n}\n` : "";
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
 * A setting a theme offers the owner, described in its `theme.json` under `options`. Layouts read the
 * choice in `options`. Besides the fields that plugins use too, there are three about looks:
 * - `color`: a single color, and `font`: one of the theme's font stacks. Each sets a CSS variable.
 * - `palette`: a whole set of CSS variables picked as one, such as a theme's color sets.
 */
export type ThemeOption = SettingField | Look;
type Look = { label: string; help?: string; default: string } & (
  | { kind: "color"; cssVar: string; contrastWith?: string }
  | { kind: "font"; cssVar: string; choices: Record<string, string> }
  | { kind: "palette"; choices: Record<string, { name: string; vars: Record<string, string> }> }
);
const looks = ["color", "font", "palette"];
const isLook = (o: ThemeOption): o is Look => looks.includes(o.kind);

const cssVarName = /^--[a-z][a-z0-9-]{0,40}$/;
const shortText = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined;
const isFontStack = (v: unknown): v is string =>
  typeof v === "string" && /^[\w\s",'.-]+$/.test(v) && v.length <= 200;
const entries = (v: unknown, max: number) =>
  v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).slice(0, max) : [];

const label = { label: z.string().trim().min(1).max(80), help: z.string().max(200).optional() };
const cssVar = z.string().regex(cssVarName, "use a name like --cf-color-accent");
const color = z
  .string()
  .refine(isColor, "use a color like #2459a6")
  .transform((c) => normalizeHex(c));
const font = z.string().refine(isFontStack, 'use font names only, like "Georgia, serif"');
const several = (choices: object) => Object.keys(choices).length >= 2;
const look = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("color"),
    ...label,
    cssVar,
    default: color,
    contrastWith: settingName.optional(),
  }),
  z.strictObject({
    kind: z.literal("font"),
    ...label,
    cssVar,
    choices: z.record(z.string().min(1).max(40), font).refine(several, "give at least two choices"),
    default: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal("palette"),
    ...label,
    choices: z
      .record(
        settingName,
        z.strictObject({
          name: z.string().trim().min(1).max(40),
          vars: z.record(cssVar, z.union([color, font], "use a color or font names")),
        }),
      )
      .refine(several, "give at least two choices"),
    default: z.string().optional(),
  }),
]);

/** What's wrong, in our words rather than the checking library's, without where: that's said already. */
const words = (shape: z.core.$ZodType, issue: z.core.$ZodIssue | undefined) =>
  issue && plainIssue(shape, issue).slice(issue.path.length ? issue.path.join(".").length + 2 : 0);

/** The options a theme's `theme.json` declares. A mistake is an error that says where it is. */
export function parseThemeOptions(json: string | undefined): Record<string, ThemeOption> {
  let raw: { options?: Record<string, unknown> } | null;
  try {
    raw = JSON.parse(json ?? "{}") as typeof raw;
  } catch (err) {
    throw new Error(`theme.json isn't valid JSON: ${(err as Error).message}`);
  }
  const wrong = (where: string, why: string | undefined) =>
    new Error(`theme.json, options.${where}: ${why ?? "isn't valid"}`);
  return Object.fromEntries(
    Object.entries(raw?.options ?? {}).map(([name, value]) => {
      const named = settingName.safeParse(name);
      if (!named.success) throw wrong(name, words(settingName, named.error.issues[0]));
      const kind = String((value as { kind?: unknown } | null)?.kind);
      const shape = looks.includes(kind) ? look : settingField;
      const read = shape.safeParse(value);
      if (!read.success) {
        const issue = read.error.issues[0];
        throw wrong([name, ...(issue?.path ?? [])].join("."), words(shape, issue));
      }
      const option = read.data as ThemeOption;
      if (!isLook(option) || option.kind === "color") return [name, option];
      const usual = (option.default as string | undefined) ?? Object.keys(option.choices)[0];
      if (!usual || !Object.hasOwn(option.choices, usual))
        throw wrong(
          `${name}.default`,
          `has to be one of its choices: ${Object.keys(option.choices).join(", ")}`,
        );
      return [name, { ...option, default: usual }];
    }),
  );
}

/** The value of each declared option: the owner's saved one when it fits, else the theme's default. */
export function resolveThemeOptions(
  declared: Record<string, ThemeOption>,
  saved: unknown,
): Record<string, SettingValue> {
  const values = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  return Object.fromEntries(
    Object.entries(declared).map(([name, o]) => {
      const v = values[name];
      if (!isLook(o)) return [name, settingValue(o, v)];
      if (o.kind === "color") return [name, isColor(v) ? normalizeHex(v) : o.default];
      return [name, typeof v === "string" && Object.hasOwn(o.choices, v) ? v : o.default];
    }),
  );
}

/** The CSS variables the options set: the chosen palette first, then single colors and fonts. */
export function themeOptionVars(
  declared: Record<string, ThemeOption>,
  saved: unknown,
): Record<string, string> {
  const values = resolveThemeOptions(declared, saved);
  const vars: Record<string, string> = {};
  for (const [key, o] of Object.entries(declared))
    if (o.kind === "palette") Object.assign(vars, o.choices[String(values[key])]?.vars);
  for (const [key, o] of Object.entries(declared)) {
    if (o.kind === "color") vars[o.cssVar] = String(values[key]);
    else if (o.kind === "font") vars[o.cssVar] = o.choices[String(values[key])] as string;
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
  /** Pages it draws in a way of its own, by their slug. */
  pages: ThemeRecommendation[];
  plugins: ThemeRecommendation[];
}

const recommendId = /^[a-z][a-z0-9-]{0,59}$/;

/**
 * The content types, pages and plugins a theme's `theme.json` recommends under `recommends`. A theme
 * can't add any of them itself (D-054): the admin shows these, and the owner decides.
 */
export function parseThemeRecommends(json: string | undefined): ThemeRecommendations {
  let raw: unknown;
  try {
    raw = (JSON.parse(json ?? "") as { recommends?: unknown })?.recommends;
  } catch {
    return { types: [], pages: [], plugins: [] };
  }
  const list = (v: unknown): ThemeRecommendation[] =>
    (Array.isArray(v) ? v : []).slice(0, 10).flatMap((item) => {
      const o = item as Record<string, unknown>;
      const id = typeof o?.id === "string" && recommendId.test(o.id) ? o.id : undefined;
      const label = shortText(o?.label, 60) ?? id;
      return id && label ? [{ id, label, why: shortText(o?.why, 160) ?? "" }] : [];
    });
  const r = raw as { types?: unknown; pages?: unknown; plugins?: unknown } | undefined;
  return { types: list(r?.types), pages: list(r?.pages), plugins: list(r?.plugins) };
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
    return settingName.safeParse(id).success ? String(id) : "site";
  } catch {
    return "site";
  }
}

/** Why the id a theme.json gives can't be used, or null. Without one, its settings are kept as "site". */
export function themeIdProblem(json: string | undefined): string | null {
  try {
    const id = (JSON.parse(json ?? "") as { id?: unknown } | null)?.id;
    const read = settingName.safeParse(id);
    if (!id || read.success) return null;
    const why = words(settingName, read.error.issues[0]);
    return `theme.json, id: ${JSON.stringify(id)} can't be used, so its settings aren't kept apart: ${why}`;
  } catch {
    return null;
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
 * The settings saved for one theme, if any. Each keeps its own, so switching away and back restores them.
 */
export function themeSettingsFor(design: Data | undefined, themeId: string): unknown {
  return (design?.themeSettings as Record<string, unknown> | null | undefined)?.[themeId];
}

/** The theme ids that have settings saved. */
export function themesWithSettings(design: Data | undefined): string[] {
  const all = design?.themeSettings;
  return all && typeof all === "object" && !Array.isArray(all) ? Object.keys(all) : [];
}
