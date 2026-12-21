// Tries the packages in dist/npm the way a person would: `npx create-contentflurry` in an empty
// folder far from this repository, then the new site has to start and answer. A small registry on
// this computer hands out our two packages and sends every other request on to npm.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localNpm, say } from "./local-npm.ts";

const pm = process.argv[2] ?? "npm";

const registry = await localNpm();
const home = mkdtempSync(join(tmpdir(), "cf-npm-"));
const registryUrl = registry.url;
const env: NodeJS.ProcessEnv = {
  ...process.env,
  npm_config_registry: registryUrl,
  npm_config_cache: join(home, "cache"),
  ...(pm === "pnpm"
    ? {
        pnpm_config_registry: registryUrl,
        pnpm_config_store_dir: join(home, "store"),
        pnpm_config_cache_dir: join(home, "cache"),
      }
    : {}),
  npm_config_yes: "true",
};
// Started through pnpm, this script carries that fact along; the new site has to see its own.
delete env.npm_config_user_agent;

const run = (command: string, args: string[], cwd: string) =>
  new Promise<number | null>((done) =>
    // pnpm can be a shell script, so run it through the shell; every word here is ours.
    spawn([command, ...args.map((a) => JSON.stringify(a))].join(" "), {
      cwd,
      env,
      stdio: "inherit",
      shell: true,
    }).on("close", done),
  );
const must = async (command: string, args: string[], cwd: string) => {
  const code = await run(command, args, cwd);
  if (code !== 0) throw new Error(`${command} ${args.join(" ")} stopped with ${code}`);
};

try {
  const began = Date.now();
  await must(
    pm === "npm" ? "npx" : pm,
    [...(pm === "npm" ? [] : ["dlx"]), "create-contentflurry", "my site", "--no-start"],
    home,
  );
  say(`\nInstalled in ${Math.round((Date.now() - began) / 1000)} seconds.`);
  const site = join(home, "my site");
  await must(pm, ["run", "doctor"], site);
  const contentflurry = (...args: string[]) =>
    must("node", ["node_modules/contentflurry/src/bin.js", ...args], site);
  await contentflurry("new", "plugin", "guestbook");
  await contentflurry("plugin", "test");

  // What a code editor sees: no mistakes in the starter or in a theme, and one where there is one.
  cpSync(new URL("../themes/starter", import.meta.url), join(site, "theme"), { recursive: true });
  const tsc = new URL("../node_modules/.bin/tsc", import.meta.url).pathname;
  const look = () => spawnSync(tsc, ["--project", "."], { cwd: site, encoding: "utf8" });
  const clean = look();
  if (clean.status !== 0) throw new Error(`Code editors would mark mistakes:\n${clean.stdout}`);
  const plugin = join(site, "plugins/guestbook/plugin.tsx");
  const text = readFileSync(plugin, "utf8");
  writeFileSync(plugin, text.replace("options.label", "options.lable"));
  if (!/lable.*Did you mean 'label'/.test(look().stdout))
    throw new Error(`Code editors wouldn't mark a misspelled setting:\n${look().stdout}`);
  writeFileSync(plugin, text);
  say("Code editors know plugins, themes and tests.");

  const port = 4600 + Math.floor(Math.random() * 300);
  const app = spawn(process.execPath, ["node_modules/contentflurry/src/bin.js", "dev"], {
    cwd: site,
    env: { ...env, CONTENTFLURRY_PORT: String(port) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    let printed = "";
    await new Promise<void>((ready, failed) => {
      app.on("exit", () => failed(new Error(`The site stopped:\n${printed}`)));
      app.stdout.on("data", (text) => {
        printed += text;
        if (printed.includes("/admin/login")) ready();
      });
    });
    const link = /http\S+\/admin\/login\S+/.exec(printed)?.[0] ?? "";
    for (const url of [`http://localhost:${port}/`, `http://localhost:${port}/sitemap.xml`, link]) {
      const path = new URL(url).pathname;
      const res = await fetch(url, { redirect: "manual" });
      say(`${res.status} ${path}`);
      if (res.status >= 400) throw new Error(`${path} answered ${res.status}`);
    }
  } finally {
    app.removeAllListeners("exit");
    app.kill();
  }
  // The file that hosts start has to load too, also with require() as Hostinger's does. It refuses
  // to run without live settings.
  for (const how of [["server.js"], ["-e", 'require("./server.js")']]) {
    const live = spawnSync(process.execPath, how, { cwd: site, env, encoding: "utf8" });
    if (live.status !== 1 || !live.stdout.includes("CONTENTFLURRY_PUBLIC_URL"))
      throw new Error(`server.js didn't check the settings:\n${live.stdout}${live.stderr}`);
  }
  say("A new site installs, starts and answers.");
} finally {
  registry.close();
  rmSync(home, { recursive: true, force: true });
}
