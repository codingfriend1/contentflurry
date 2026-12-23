import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  designCss,
  parseThemeOptions,
  resolveThemeOptions,
  themeOptionVars,
} from "../src/index.ts";

describe("designCss", () => {
  const declared = parseThemeOptions(
    JSON.stringify({
      options: {
        accent: { kind: "color", label: "Links", cssVar: "--cf-color-accent", default: "#2459a6" },
        dates: { kind: "boolean", label: "Show dates", default: true },
      },
    }),
  );

  it("is empty until something is saved", () => {
    expect(designCss(undefined, declared)).toBe("");
    expect(designCss({ accent: "#8a3b12" }, {})).toBe("");
  });

  it("writes the saved colors as variables", () => {
    expect(designCss({ accent: "#8A3B12", dates: false }, declared)).toBe(
      ":root {\n  --cf-color-accent: #8a3b12;\n}\n",
    );
  });

  it("drops anything that could inject CSS", () => {
    expect(designCss({ accent: "red; } body { display:none" }, declared)).toContain(": #2459a6;");
  });
});

describe("design colors", () => {
  it("measures contrast like WCAG", () => {
    expect(contrastRatio("#000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#fff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#fff", "#fff")).toBe(1);
  });
});

describe("theme options", () => {
  const declared = parseThemeOptions(
    JSON.stringify({
      options: {
        header: {
          kind: "choice",
          label: "Header",
          choices: { left: "Left", center: "Centered" },
          default: "center",
        },
        dates: { kind: "boolean", label: "Show dates", default: true },
      },
    }),
  );

  it("are read from theme.json, if it has any", () => {
    expect(Object.keys(declared)).toEqual(["header", "dates"]);
    expect(parseThemeOptions("{}")).toEqual({});
    expect(parseThemeOptions(undefined)).toEqual({});
  });

  it.each([
    ["bad key", { kind: "boolean", label: "x" }, "options.bad key: use letters and digits"],
    ["a", { kind: "boolean" }, "options.a.label"],
    ["a", { kind: "choice", label: "A", choices: { x: "X" } }, "choices: give at least two"],
    ["a", { kind: "choice", label: "A", choices: { x: "X", y: "Y" }, default: "z" }, "x, y"],
    ["a", { kind: "richText", label: "A" }, "options.a.kind: use a kind that works"],
    ["a", { kind: "text", label: "A", maxLength: 5, default: "too long" }, "up to 5 characters"],
    ["a", { kind: "number", label: "A", min: 5, max: 1 }, "between 5 and 1"],
    [
      "a",
      { kind: "color", label: "A", cssVar: "color; x", default: "#000" },
      "a.cssVar: use a name",
    ],
    ["a", { kind: "color", label: "A", cssVar: "--x", default: "red;}" }, "use a color like"],
    [
      "a",
      { kind: "font", label: "A", cssVar: "--x", choices: { A: "x;}", B: "serif" } },
      "font names",
    ],
  ])("say where a mistake is: %s %j", (name, option, message) => {
    const json = JSON.stringify({ options: { [name]: option } });
    expect(() => parseThemeOptions(json)).toThrow(message);
  });
  it("say when theme.json can't be read", () => {
    expect(() => parseThemeOptions("{not json")).toThrow("theme.json isn't valid JSON");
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
          kind: "palette",
          label: "Colors",
          choices: {
            day: {
              name: "Day",
              vars: { "--cf-color-accent": "#2459A6", "--cf-font-ui": "Georgia, serif" },
            },
            night: { name: "Night", vars: { "--cf-color-accent": "#fff" } },
          },
        },
        text: {
          kind: "color",
          label: "Text",
          cssVar: "--cf-color-text",
          default: "#222222",
          contrastWith: "colors",
        },
        body: {
          kind: "font",
          label: "Body",
          cssVar: "--cf-font-body",
          choices: { Serif: "Georgia, serif", Sans: "system-ui, sans-serif" },
        },
      },
    }),
  );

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
      const palettes = Object.values(opts).filter((o) => o.kind === "palette");
      expect(palettes.length).toBeGreaterThan(0);
      for (const p of palettes) {
        if (p.kind !== "palette") continue;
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
        note: { kind: "text", label: "Note", maxLength: 5, default: "hello" },
        count: { kind: "number", label: "Count", min: 3, max: 24, step: 3, default: 9 },
        order: { kind: "choice", label: "Order", choices: { a: "A", b: "B" }, default: "b" },
        shows: {
          kind: "choice",
          many: true,
          label: "Shows",
          choices: { x: "X", y: "Y", z: "Z" },
          default: ["z", "x"],
        },
        hero: { kind: "media", label: "Hero" },
      },
    }),
  );

  it("has each kind start at its default", () => {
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

describe("a theme's settings that can't be used", () => {
  it("says what's wrong in plain words, and where", () => {
    const wrong = (options: unknown) => () => parseThemeOptions(JSON.stringify({ options }));
    expect(wrong({ dates: { kind: "boolean", label: "" } })).toThrow(
      "theme.json, options.dates.label: it can't be empty",
    );
    expect(wrong({ dates: { kind: "boolean", label: "x".repeat(200) } })).toThrow(/at most/);
    for (const options of [
      { dates: { kind: "boolean", label: "" } },
      { dates: { kind: "number", label: "Size", min: "a" } },
      { "Bad Name": { kind: "boolean", label: "x" } },
    ])
      expect(wrong(options)).toThrow(/^(?!.*(Too (small|big)|Invalid input|expected))/);
  });
});
