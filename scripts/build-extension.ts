// Builds dist/contentflurry.mcpb, the file people install in the Claude desktop app.
// Node won't strip TypeScript types inside node_modules, so our packages are transpiled to .js here.
import { execFileSync, execSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { transform } from "sucrase";

const root = new URL("..", import.meta.url).pathname;
const out = join(root, "build/extension");
const server = join(out, "server");

rmSync(out, { recursive: true, force: true });
// pnpm may be a shell script, so run it through the shell; every argument here is ours.
const run = (args: string[]) =>
  execSync(`pnpm ${args.map((a) => JSON.stringify(a)).join(" ")}`, { cwd: root, stdio: "inherit" });

run([
  "--config.node-linker=hoisted",
  "--filter",
  "@contentflurry/desktop",
  "deploy",
  "--prod",
  server,
]);
for (const junk of [
  "test",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "node_modules/.bin",
  "node_modules/.pnpm",
  "node_modules/.modules.yaml",
  "node_modules/.pnpm-workspace-state-v1.json",
]) {
  rmSync(join(server, junk), { recursive: true, force: true });
}

const relImport = /((?:from|import)\s*\(?\s*)(["'])(\.{1,2}\/[^"']+)\.ts\2/g;

function transpileDir(dir: string): void {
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
      writeFileSync(full.replace(/\.ts$/, ".js"), code.replace(relImport, "$1$2$3.js$2"));
      unlinkSync(full);
    } else if (name === "package.json") {
      // Dependency specs point at the build machine's folders; nothing reads them at runtime.
      const pkg = JSON.parse(
        readFileSync(full, "utf8").replace(/(\.\/src\/[\w/-]+)\.ts"/g, '$1.js"'),
      );
      delete pkg.dependencies;
      delete pkg.devDependencies;
      writeFileSync(full, `${JSON.stringify(pkg, null, 2)}\n`);
    }
    // .tsx files are theme code (the theme SDK's included): the sandbox compiles them from source.
  }
}
transpileDir(join(server, "src"));
writeFileSync(
  join(server, "package.json"),
  `${JSON.stringify({ name: "contentflurry-desktop", private: true, type: "module" }, null, 2)}\n`,
);
for (const pkg of readdirSync(join(server, "node_modules/@contentflurry"))) {
  // Themes are source the sandbox compiles itself, .ts files included: compiling them here would
  // break their imports (a theme's `./data.ts` would become data.js).
  if (pkg.startsWith("theme-") && pkg !== "theme-sdk") continue;
  transpileDir(join(server, "node_modules/@contentflurry", pkg));
}

// The bundle is shared with other people: it must not reveal where it was built.
let leaks = "";
try {
  leaks = execFileSync("grep", ["-rl", root.replace(/\/$/, ""), server], {
    encoding: "utf8",
  }).trim();
} catch {
  // grep exits with 1 when nothing matches: the bundle is clean.
}
if (leaks) throw new Error(`Build paths leaked into the extension:\n${leaks}`);

cpSync(join(root, "packages/desktop/extension/manifest.json"), join(out, "manifest.json"));
mkdirSync(join(root, "dist"), { recursive: true });
run(["exec", "mcpb", "validate", join(out, "manifest.json")]);
run(["exec", "mcpb", "pack", out, join(root, "dist/contentflurry.mcpb")]);
