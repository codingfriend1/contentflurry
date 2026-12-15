import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  designCss,
  parseThemeOptions,
  resolveThemeOptions,
  themeColorDefaults,
  themeOptionVars,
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

describe("theme settings that set CSS", () => {
  const declared = parseThemeOptions(
    JSON.stringify({
      options: {
        colors: {
          type: "palette",
          label: "Colors",
          choices: {
            day: {
              name: "Day",
              vars: { "--cf-color-accent": "#2459A6", "--cf-font-ui": "Georgia, serif" },
            },
            bad: {
              name: "Bad",
              vars: { "--cf-color-accent": "red; } body {", "--cf-font-ui": "url(x)" },
            },
          },
        },
        text: {
          type: "color",
          label: "Text",
          cssVar: "--cf-color-text",
          default: "#222222",
          contrastWith: "colors",
        },
        body: {
          type: "font",
          label: "Body",
          cssVar: "--cf-font-body",
          choices: { Serif: "Georgia, serif", Evil: "x;}", Sans: "system-ui, sans-serif" },
        },
        sneaky: { type: "color", label: "Sneaky", cssVar: "color; x", default: "#000000" },
      },
    }),
  );

  it("keeps only plain colors, font names and safe variable names", () => {
    expect(Object.keys(declared)).toEqual(["colors", "text", "body"]);
    expect(declared.colors?.type === "palette" && declared.colors.choices.bad?.vars).toEqual({});
    expect(declared.body?.type === "font" && Object.keys(declared.body.choices)).toEqual([
      "Serif",
      "Sans",
    ]);
  });

  it("writes the chosen palette, then single colors and fonts on top", () => {
    expect(themeOptionVars(declared, { colors: "day", text: "#ABCDEF", body: "Sans" })).toEqual({
      "--cf-color-accent": "#2459a6",
      "--cf-font-ui": "Georgia, serif",
      "--cf-color-text": "#abcdef",
      "--cf-font-body": "system-ui, sans-serif",
    });
    const css = designCss({ options: { text: "red;}body{" } }, declared);
    expect(css).toContain("--cf-color-text: #222222;");
    expect(css).not.toContain("body{");
  });

  it("every color set in the built-in themes is easy to read", () => {
    for (const theme of ["editorial"]) {
      const opts = parseThemeOptions(
        readFileSync(new URL(`../../../themes/${theme}/theme.json`, import.meta.url), "utf8"),
      );
      const palettes = Object.values(opts).filter((o) => o.type === "palette");
      expect(palettes.length).toBeGreaterThan(0);
      for (const p of palettes) {
        if (p.type !== "palette") continue;
        expect(Object.keys(p.choices)).toHaveLength(3);
        for (const [id, c] of Object.entries(p.choices)) {
          const v = (n: string) => c.vars[`--cf-color-${n}`] as string;
          const bg = v("background");
          for (const [what, a, b] of [
            ["text", v("text"), bg],
            ["headings", v("heading"), bg],
            ["links", v("accent"), bg],
            ["panels", v("text"), v("surface")],
            ["buttons", v("on-accent"), v("accent")],
          ] as const)
            expect(contrastRatio(a, b), `${theme}/${id} ${what}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe("text, number, list and image settings", () => {
  const declared = parseThemeOptions(
    JSON.stringify({
      options: {
        note: { type: "text", label: "Note", maxLength: 5, default: "hello world" },
        count: { type: "number", label: "Count", min: 3, max: 24, step: 3, default: 9 },
        badRange: { type: "number", label: "Bad", min: 5, max: 1 },
        order: { type: "select", label: "Order", choices: { a: "A", b: "B" }, default: "b" },
        shows: {
          type: "multiselect",
          label: "Shows",
          choices: { x: "X", y: "Y", z: "Z" },
          default: ["z", "x", "nope"],
        },
        hero: { type: "image", label: "Hero" },
      },
    }),
  );

  it("reads each kind and fixes defaults to fit", () => {
    expect(Object.keys(declared)).toEqual(["note", "count", "order", "shows", "hero"]);
    expect(resolveThemeOptions(declared, {})).toEqual({
      note: "hello",
      count: 9,
      order: "b",
      shows: ["x", "z"],
      hero: "",
    });
  });

  it("keeps saved values only when they fit what the theme declared", () => {
    expect(
      resolveThemeOptions(declared, {
        note: "a long note",
        count: "100",
        order: "c",
        shows: ["y", "y", "q"],
        hero: "abc-123",
      }),
    ).toEqual({ note: "a lon", count: 24, order: "b", shows: ["y"], hero: "abc-123" });
    expect(resolveThemeOptions(declared, { count: 7, shows: [], hero: "../x" })).toMatchObject({
      count: 6,
      shows: [],
      hero: "",
    });
  });
});
