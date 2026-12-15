import type { Data } from "../data/broker.ts";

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
 * A style kit: a whole set of colors (and fonts) a theme offers as one choice, so the owner picks a
 * look that was designed and checked rather than mixing single colors. A theme declares kits in its
 * styles.css as `[data-cf-kit="id"] { --cf-kit-name: "Name"; --cf-color-…: #hex; … }`; the first is
 * the theme's default and should match its `:root` values.
 */
export interface StyleKit {
  id: string;
  name: string;
  /** CSS variable to value, only `--cf-color-*` hex colors and `--cf-font-*` font stacks. */
  vars: Record<string, string>;
}

const isFontStack = (v: string) => /^[\w\s",'.-]+$/.test(v) && v.length <= 200;

/** The style kits a theme declares in its CSS, in order. Values that aren't plain colors or font names are dropped. */
export function themeKits(css: string): StyleKit[] {
  const kits: StyleKit[] = [];
  for (const m of css.matchAll(/\[data-cf-kit="([a-z0-9-]{1,40})"\]\s*\{([^}]*)\}/g)) {
    const [, id, body] = m as unknown as [string, string, string];
    let name = id;
    const vars: Record<string, string> = {};
    for (const d of body.split(";")) {
      const i = d.indexOf(":");
      if (i < 0) continue;
      const prop = d.slice(0, i).trim();
      const value = d.slice(i + 1).trim();
      if (prop === "--cf-kit-name") name = value.replace(/^["']|["']$/g, "").slice(0, 40) || id;
      else if (/^--cf-color-[a-z-]+$/.test(prop) && isColor(value))
        vars[prop] = normalizeHex(value);
      else if (/^--cf-font-[a-z-]+$/.test(prop) && isFontStack(value)) vars[prop] = value;
    }
    if (!kits.some((k) => k.id === id)) kits.push({ id, name, vars });
  }
  return kits;
}

/**
 * CSS for a site's design settings; empty when nothing is set. A chosen style kit from the theme
 * wins; colors saved before kits existed still apply until a kit is chosen. Invalid values are skipped.
 */
export function designCss(design: Data | undefined, kits: StyleKit[] = []): string {
  const kit = kits.find((k) => k.id === design?.style);
  if (kit) {
    const lines = Object.entries(kit.vars).map(([k, v]) => `  ${k}: ${v};`);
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
