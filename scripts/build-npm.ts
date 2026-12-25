// Builds the two packages people install from npm, as .tgz files in dist/npm:
// - contentflurry: everything, with our own packages bundled inside, so there's one thing to
//   install and update, and none of the inner names has to exist on npm.
// - create-contentflurry: the one-command installer.
import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { latestVersion } from "../packages/core/src/data/schema.ts";
import { transpileDir } from "./transpile.ts";

const root = new URL("..", import.meta.url).pathname;
const build = join(root, "build/npm");
const out = join(build, "contentflurry");
const dist = join(root, "dist/npm");
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

for (const dir of [build, dist]) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

const cli = json(join(root, "packages/cli/package.json"));
const installer = json(join(root, "packages/create-contentflurry/package.json"));
// The installer asks for exactly its own version of contentflurry.
if (installer.version !== cli.version)
  throw new Error(`Versions differ: cli ${cli.version}, create-contentflurry ${installer.version}`);
if (cli.releases[0]?.version !== cli.version)
  throw new Error(`Say what's new in ${cli.version} first, under releases in packages/cli`);

/** Only what git tracks is copied, so nothing that happens to be on this computer can get out. */
const copyTracked = (from: string, to: string) => {
  const files = execFileSync("git", ["ls-files", "-z", from], { cwd: root, encoding: "utf8" });
  for (const file of files.split("\0").filter(Boolean)) {
    const rel = file.slice(from.length + 1);
    if (/^(test|client)\//.test(rel)) continue;
    if (existsSync(join(root, file))) cpSync(join(root, file), join(to, rel), { recursive: true });
  }
};

const folderOf = (name: string) => {
  const short = name.replace("@contentflurry/", "");
  if (short.endsWith("-sdk")) return `packages/${short}`;
  const [, kind, id] = /^(theme|plugin)-(.+)$/.exec(short) ?? [];
  if (kind) return `${kind}s/${id}`;
  return existsSync(join(root, "libraries", short)) ? `libraries/${short}` : `packages/${short}`;
};

// Our own packages, followed from the CLI, and the outside packages they need between them.
const inner = new Map<string, string>();
const outside: Record<string, string> = {};
const follow = (pkg: { dependencies?: Record<string, string> }) => {
  for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
    if (!spec.startsWith("workspace:")) {
      if (outside[name] && outside[name] !== spec)
        throw new Error(`Two versions of ${name}: ${outside[name]} and ${spec}`);
      outside[name] = spec;
    } else if (!inner.has(name)) {
      inner.set(name, folderOf(name));
      follow(json(join(root, folderOf(name), "package.json")));
    }
  }
};
follow(cli);

copyTracked("packages/cli", out);
transpileDir(join(out, "src"));
for (const [name, folder] of inner) {
  const to = join(out, "node_modules", name);
  copyTracked(folder, to);
  // Themes and plugins are source the sandbox compiles itself; compiling them here would break that.
  if (/^(packages|libraries)\//.test(folder)) transpileDir(to);
  const pkg = json(join(to, "package.json"));
  delete pkg.dependencies;
  delete pkg.devDependencies;
  pkg.version = cli.version;
  writeFileSync(join(to, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
}

// Types for code editors, for the packages a site's plugins, themes and tests import.
execFileSync(
  join(root, "node_modules/.bin/tsc"),
  ["--project", "scripts/tsconfig.types.json", "--outDir", join(build, "types")],
  { cwd: root, stdio: "inherit" },
);
const types = ["cli/src/testing", "plugins/src/testing", "plugin-sdk", "theme-sdk", "schema"];
for (const path of types.map((t) => (t.includes("/") ? `${t}.d.ts` : t)))
  cpSync(join(build, "types/packages", path), join(out, "types", path), { recursive: true });
// The libraries the types above name, such as the collections library's fields.
cpSync(join(build, "types/libraries/collections"), join(out, "types/collections"), {
  recursive: true,
});
// Not made by the compiler, so it isn't among those, and nothing there names it yet.
const sdkTypes = join(out, "types/theme-sdk/src");
cpSync(join(root, "packages/theme-sdk/src/originals.d.ts"), join(sdkTypes, "originals.d.ts"));
const sdk = join(sdkTypes, "index.d.ts");
writeFileSync(sdk, `/// <reference path="./originals.d.ts" />\n${readFileSync(sdk, "utf8")}`);
cpSync(join(root, "packages/cli/tsconfig.site.json"), join(out, "tsconfig.json"));

const sorted = (o: Record<string, string>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify(
    {
      name: "contentflurry",
      version: cli.version,
      // What changed, shown in the admin of sites that check for new versions (D-098).
      releases: cli.releases,
      // So a site can say before an update whether what it stores changes (D-240).
      database: latestVersion,
      description:
        "A WordPress alternative built with security in mind: an open-source CMS on Node.js and SQLite, with sandboxed plugins and themes.",
      // The same for both packages: what people search npm for.
      keywords: installer.keywords,
      license: cli.license,
      type: "module",
      bin: { contentflurry: "src/bin.js" },
      exports: {
        ".": "./src/index.js",
        "./testing": { types: "./types/cli/src/testing.d.ts", default: "./src/testing.js" },
        "./tsconfig.json": "./tsconfig.json",
        "./package.json": "./package.json",
      },
      files: ["src", "types", "tsconfig.json"],
      engines: { node: ">=24.11" },
      homepage: "https://contentflurry.com",
      repository: installer.repository.url
        ? { type: "git", url: installer.repository.url }
        : undefined,
      bugs: "https://github.com/codingfriend1/contentflurry/issues",
      dependencies: sorted({
        ...outside,
        ...Object.fromEntries([...inner.keys()].map((n) => [n, cli.version])),
      }),
      bundleDependencies: [...inner.keys()].sort(),
    },
    null,
    2,
  )}\n`,
);
cpSync(join(root, "LICENSE"), join(out, "LICENSE"));
cpSync(join(root, "packages/cli/README.md"), join(out, "README.md"));

const installerOut = join(build, "create-contentflurry");
copyTracked("packages/create-contentflurry", installerOut);
cpSync(join(root, "LICENSE"), join(installerOut, "LICENSE"));

// Anyone can read what's on npm, for good: it must not say where it was built.
for (const dir of [out, installerOut]) {
  let leaks = "";
  try {
    leaks = execFileSync("grep", ["-rlE", `${root.replace(/\/$/, "")}|/Users/|/home/runner`, dir], {
      encoding: "utf8",
    }).trim();
  } catch {
    // grep exits with 1 when nothing matches: the package is clean.
  }
  if (leaks) throw new Error(`Build paths leaked into the package:\n${leaks}`);
  execSync(`npm pack --silent --pack-destination ${JSON.stringify(dist)}`, {
    cwd: dir,
    stdio: "inherit",
  });
}
