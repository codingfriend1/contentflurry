// Builds dist/contentflurry.mcpb, the file people install in the Claude desktop app.
import { execFileSync, execSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { transpileDir } from "./transpile.ts";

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

transpileDir(join(server, "src"));
writeFileSync(
  join(server, "package.json"),
  `${JSON.stringify({ name: "contentflurry-desktop", private: true, type: "module" }, null, 2)}\n`,
);
for (const pkg of readdirSync(join(server, "node_modules/@contentflurry"))) {
  // Themes and plugins are source the sandbox compiles itself, .ts files included: compiling them here would
  // break their imports (a theme's `./data.ts` would become data.js).
  if (/^(theme|plugin)-/.test(pkg) && !pkg.endsWith("-sdk")) continue;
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
// Run without installing it, so its own dependencies stay out of the site's: the demo installs everything.
const mcpb = ["--package=@anthropic-ai/mcpb@2.1.2", "dlx", "mcpb"];
run([...mcpb, "validate", join(out, "manifest.json")]);
run([...mcpb, "pack", out, join(root, "dist/contentflurry.mcpb")]);
