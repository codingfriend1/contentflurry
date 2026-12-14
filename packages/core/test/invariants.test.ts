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
    const importers = sourceFiles(join(root, "packages"))
      .filter((f) => /from\s+["']node:sqlite["']/.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f));
    expect(importers).toEqual(["packages/core/src/data/database.ts"]);
  });
});
