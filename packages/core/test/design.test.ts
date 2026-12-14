import { describe, expect, it } from "vitest";
import { contrastRatio, designCss, themeColorDefaults } from "../src/index.ts";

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
