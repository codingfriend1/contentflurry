import { describe, expect, it } from "vitest";
import { extendsTheme, extendTheme } from "../src/index.ts";

const base = {
  "index.tsx": 'import { Shell } from "./components/Shell.tsx";',
  "components/Shell.tsx": "export const Shell = 1;",
  "styles.css": "a { color: red }",
  "theme.json": JSON.stringify({
    id: "starter",
    version: "1.5.0",
    releases: [{ version: "1.5.0", changes: ["New"] }],
    options: {
      accent: { kind: "boolean", label: "Accent" },
      wide: { kind: "boolean", label: "W" },
    },
  }),
};
const json = (files: Record<string, string>) => JSON.parse(files["theme.json"] ?? "");

describe("a theme that builds on another", () => {
  it("is all of the other one when nothing differs", () => {
    const own = { "theme.json": '{ "extends": "starter" }' };
    expect(extendsTheme(own)).toBe("starter");
    const files = extendTheme(base, own);
    expect(Object.keys(files).sort()).toEqual(Object.keys(base).sort());
    expect(files["styles.css"]).toBe(base["styles.css"]);
    expect(json(files)).toMatchObject(JSON.parse(base["theme.json"]));
    expect(extendsTheme(files)).toBeNull();
  });

  it("replaces a file, adds to the styles, and changes one setting at a time", () => {
    const files = extendTheme(base, {
      "components/Shell.tsx": "export const Shell = 2;",
      "styles.css": "a { color: blue }",
      "theme.json": JSON.stringify({
        extends: "starter",
        version: "0.1.0",
        options: { accent: null, wide: { kind: "boolean", label: "Wide" } },
      }),
    });
    expect(files["components/Shell.tsx"]).toContain("2");
    expect(files).not.toHaveProperty("components/Shell.original.tsx");
    expect(files["styles.css"]).toBe("a { color: red }\na { color: blue }");
    expect(json(files)).toMatchObject({
      id: "starter",
      version: "0.1.0",
      releases: [],
      options: { wide: { kind: "boolean", label: "Wide" } },
    });
    expect(json(files).options).not.toHaveProperty("accent");
  });

  it("starts with the colors its own theme.json gives, which its styles can still change", () => {
    const accent = {
      kind: "color",
      label: "Links",
      cssVar: "--cf-color-accent",
      default: "#3f6b3c",
    };
    const files = extendTheme(base, {
      "styles.css": "b { color: blue }",
      "theme.json": JSON.stringify({ extends: "starter", options: { accent, wide: null } }),
    });
    expect(files["styles.css"]).toMatch(
      /^a \{ color: red \}\n:root \{\n {2}--cf-color-accent: #3f6b3c;\n\}\n+b \{ color: blue \}$/,
    );
  });

  it("keeps the replaced file beside the new one when that uses it", () => {
    const own = 'import { Shell as Original } from "./Shell.original.tsx";';
    const files = extendTheme(base, { "components/Shell.tsx": own });
    expect(files["components/Shell.original.tsx"]).toBe(base["components/Shell.tsx"]);
  });

  it("says when theme.json can't be read", () => {
    expect(() => extendsTheme({ "theme.json": "{ oops" })).toThrow(/theme\.json can't be read/);
  });
});
