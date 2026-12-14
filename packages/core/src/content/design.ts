import type { Data } from "../data/broker.ts";

// Turns the published `design` settings into CSS variables. Core writes this CSS, not the theme,
// and only from validated values, so a setting can't inject other CSS.

const fontStacks: Record<string, string> = {
  "System sans-serif":
    'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  Georgia: 'Georgia, "Times New Roman", serif',
  "Source Serif 4": '"Source Serif 4", Georgia, "Times New Roman", serif',
};

const colors: Record<string, string> = {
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

/** CSS for a site's design settings; empty when nothing is set. Invalid values are skipped. */
export function designCss(design: Data | undefined): string {
  const lines: string[] = [];
  for (const [field, variable] of Object.entries(colors)) {
    const value = design?.[field];
    if (isColor(value)) lines.push(`  ${variable}: ${value.trim()};`);
  }
  for (const [field, variable] of Object.entries(fonts)) {
    const stack = fontStacks[String(design?.[field])];
    if (stack) lines.push(`  ${variable}: ${stack};`);
  }
  return lines.length ? `:root {\n${lines.join("\n")}\n}\n` : "";
}
