// Node won't strip TypeScript types inside node_modules, so what we ship is transpiled to .js.
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { transform } from "sucrase";

const relImport = /((?:from|import)\s*\(?\s*)(["'])(\.{1,2}\/[^"']+)\.ts\2/g;

/**
 * Versions before 0.26.0 send every import of these two to their own, also from the version they're
 * updating to. By another name, the new version gets its own.
 */
const oncePointed = /((?:from|import)\s*\(?\s*["']@contentflurry\/(?:core|schema))(["'])/g;

/** Turns a copied package's .ts files into .js, in place, and drops its tests. */
export function transpileDir(dir: string): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "test") transpileDir(full);
      continue;
    }
    if (name.endsWith(".ts") && !name.endsWith(".d.ts")) {
      const code = transform(readFileSync(full, "utf8"), {
        transforms: ["typescript"],
        filePath: full,
      }).code;
      writeFileSync(
        full.replace(/\.ts$/, ".js"),
        code.replace(relImport, "$1$2$3.js$2").replace(oncePointed, "$1/index$2"),
      );
      unlinkSync(full);
    } else if (name === "package.json") {
      // Dependency specs point at the build machine's folders; nothing reads them at runtime.
      const pkg = JSON.parse(
        readFileSync(full, "utf8").replace(/(\.\/src\/[\w/-]+)\.ts"/g, '$1.js"'),
      );
      delete pkg.dependencies;
      delete pkg.devDependencies;
      if (["@contentflurry/core", "@contentflurry/schema"].includes(pkg.name))
        pkg.exports["./index"] = pkg.exports["."];
      writeFileSync(full, `${JSON.stringify(pkg, null, 2)}\n`);
    }
    // .tsx files are theme code (the theme SDK's included): the sandbox compiles them from source.
  }
}
