import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules") return [];
    const p = join(dir, e.name);
    return e.isDirectory() ? sourceFiles(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("invariant 1: one path to data", () => {
  it("only the data broker's database module imports node:sqlite", () => {
    const importers = ["libraries", "packages"]
      .flatMap((dir) => sourceFiles(join(root, dir)))
      .filter((f) => /from\s+["']node:sqlite["']/.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f));
    expect(importers).toEqual(["packages/core/src/data/database.ts"]);
  });

  it("outside the core, the database is only opened and handed to the broker", () => {
    // Asking a table directly would skip every check, so only the core's own code does it.
    const asks = /\bdb\.(?:ask|run|exec|[a-z]\w*\.(?:find|every|add|first|all))\b/;
    const direct = ["libraries", "packages"]
      .flatMap((dir) => sourceFiles(join(root, dir)))
      .map((f) => relative(root, f))
      .filter((f) => !f.startsWith("packages/core/") && !f.startsWith("libraries/query/"))
      .filter((f) => !/\/(test|e2e)\//.test(f))
      .filter((f) => asks.test(readFileSync(join(root, f), "utf8")));
    expect(direct).toEqual([]);
  });
});

describe("libraries know nothing about ContentFlurry", () => {
  const libraries = readdirSync(join(root, "libraries"));

  it("a library imports only other libraries, never ContentFlurry's packages", () => {
    const wrong = sourceFiles(join(root, "libraries")).flatMap((f) =>
      [
        ...readFileSync(f, "utf8").matchAll(
          /from\s+["'](@contentflurry\/[^"'/]+|[^"']*packages\/)/g,
        ),
      ]
        .map((m) => m[1] as string)
        .filter((name) => !libraries.includes(name.replace("@contentflurry/", "")))
        .map((name) => `${relative(root, f)}: ${name}`),
    );
    expect(wrong).toEqual([]);
  });

  it("a library's code never names ContentFlurry", () => {
    const named = sourceFiles(join(root, "libraries"))
      .filter((f) => /contentflurry(?!\/)/i.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f));
    expect(named).toEqual([]);
  });

  it("every library is private, with a README", () => {
    for (const name of libraries) {
      const pkg = JSON.parse(readFileSync(join(root, "libraries", name, "package.json"), "utf8"));
      expect(pkg).toMatchObject({ name: `@contentflurry/${name}`, private: true });
      expect(readFileSync(join(root, "libraries", name, "README.md"), "utf8")).toMatch(/```ts/);
    }
  });
});
