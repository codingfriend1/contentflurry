import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  designCss,
  parseThemeOptions,
  resolveThemeOptions,
  themeColorDefaults,
  themeKits,
} from "../src/index.ts";

describe("designCss", () => {
  it("is empty without settings", () => {
    expect(designCss(undefined)).toBe("");
    expect(designCss({})).toBe("");
  });

  it("writes valid colors and known fonts as variables", () => {
    const css = designCss({
      accentColor: "#2459A6",
      headingFont: "Source Serif 4",
      uiFont: "Theme default",
    });
    expect(css).toContain("--cf-color-accent: #2459A6;");
    expect(css).toContain('--cf-font-heading: "Source Serif 4"');
    expect(css).not.toContain("--cf-font-ui");
  });

  it("drops anything that could inject CSS", () => {
    const css = designCss({ accentColor: "red; } body { display:none", textColor: "#fff}" });
    expect(css).toBe("");
  });
});

describe("design colors", () => {
  it("measures contrast like WCAG", () => {
    expect(contrastRatio("#000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#fff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#fff", "#fff")).toBe(1);
  });

  it("reads a theme's own colors from its CSS", () => {
    expect(themeColorDefaults(":root{ --cf-color-accent:#2459A6; --cf-color-text: #abc }")).toEqual(
      {
        accentColor: "#2459a6",
        textColor: "#aabbcc",
      },
    );
  });
});

describe("style kits", () => {
  const css = `:root{--cf-color-accent:#111}
    [data-cf-kit="day"] { --cf-kit-name: "Day"; --cf-color-accent: #2459A6; --cf-font-ui: Georgia, serif; }
    [data-cf-kit="bad"] { --cf-kit-name: "Bad"; --cf-color-accent: red; --cf-font-ui: url(x); --other: #fff; }`;

  it("reads a theme's kits, keeping only plain colors and font names", () => {
    expect(themeKits(css)).toEqual([
      {
        id: "day",
        name: "Day",
        vars: { "--cf-color-accent": "#2459a6", "--cf-font-ui": "Georgia, serif" },
      },
      { id: "bad", name: "Bad", vars: {} },
    ]);
  });

  it("writes the chosen kit, which wins over older single colors", () => {
    const out = designCss({ style: "day", accentColor: "#ff0000" }, themeKits(css));
    expect(out).toBe(
      ":root {\n  --cf-color-accent: #2459a6;\n  --cf-font-ui: Georgia, serif;\n}\n",
    );
    expect(designCss({ style: "missing" }, themeKits(css))).toBe("");
  });

  it("every built-in theme offers three kits that are easy to read", () => {
    for (const theme of ["editorial", "starter"]) {
      const kits = themeKits(
        readFileSync(new URL(`../../../themes/${theme}/styles.css`, import.meta.url), "utf8"),
      );
      expect(kits).toHaveLength(3);
      for (const k of kits) {
        const v = (n: string) => k.vars[`--cf-color-${n}`] as string;
        const bg = v("background");
        expect(contrastRatio(v("text"), bg), `${theme}/${k.id} text`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(v("accent"), bg), `${theme}/${k.id} links`).toBeGreaterThanOrEqual(
          4.5,
        );
        if (k.vars["--cf-color-heading"])
          expect(
            contrastRatio(v("heading"), bg),
            `${theme}/${k.id} headings`,
          ).toBeGreaterThanOrEqual(4.5);
        if (k.vars["--cf-color-muted"])
          expect(contrastRatio(v("muted"), bg), `${theme}/${k.id} muted`).toBeGreaterThanOrEqual(
            4.5,
          );
        if (k.vars["--cf-color-surface"])
          expect(
            contrastRatio(v("text"), v("surface")),
            `${theme}/${k.id} panels`,
          ).toBeGreaterThanOrEqual(4.5);
        if (k.vars["--cf-color-on-accent"])
          expect(
            contrastRatio(v("on-accent"), v("accent")),
            `${theme}/${k.id} buttons`,
          ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("theme options", () => {
  const declared = parseThemeOptions(
    JSON.stringify({
      options: {
        header: {
          type: "choice",
          label: "Header",
          choices: { left: "Left", center: "Centered" },
          default: "center",
        },
        dates: { type: "boolean", label: "Show dates", default: true },
        "bad key": { type: "boolean", label: "x" },
        lonely: { type: "choice", label: "One choice", choices: { a: "A" } },
        nolabel: { type: "boolean" },
      },
    }),
  );

  it("keeps well-formed options and drops the rest", () => {
    expect(Object.keys(declared)).toEqual(["header", "dates"]);
    expect(parseThemeOptions("{not json")).toEqual({});
    expect(parseThemeOptions(undefined)).toEqual({});
  });

  it("uses saved values only when they fit, otherwise the theme's defaults", () => {
    expect(resolveThemeOptions(declared, undefined)).toEqual({ header: "center", dates: true });
    expect(resolveThemeOptions(declared, { header: "left", dates: false, extra: 1 })).toEqual({
      header: "left",
      dates: false,
    });
    expect(resolveThemeOptions(declared, { header: "<script>", dates: "no" })).toEqual({
      header: "center",
      dates: true,
    });
  });
});
