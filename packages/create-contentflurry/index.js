#!/usr/bin/env node
// Makes a ContentFlurry site folder, installs ContentFlurry in it and starts it. Plain JavaScript
// with no packages of its own, so it starts fast and can tell people on an old Node.js what to do.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const minNode = [24, 11];

const messages = {
  help: `Usage: npx create-contentflurry [folder] [--no-start]

Makes a ContentFlurry site in the folder, installs what it needs and opens it on this computer.
Nothing goes online.

  --no-start  Make the site and install, but don't start it`,
  oldNode: (found) =>
    `ContentFlurry needs Node.js 24.11 or newer, and this is ${found}.\nGet the current version from https://nodejs.org, then run this again.`,
  ask: "Folder for your site [my-site]: ",
  notEmpty: (dir) =>
    `${dir} already has files in it, so nothing was changed.\nChoose a new folder name, such as: npx create-contentflurry my-new-site`,
  unknown: (flag) => `There's no option called ${flag}.`,
  making: (dir) => `Making your site in ${dir}`,
  installing: "Installing ContentFlurry. This can take a minute.",
  installFailed: (dir, pm) =>
    `\nThe site folder is made, but installing didn't finish. Check your internet connection, then run:\n\n  cd ${dir}\n  ${pm} install\n  ${pm} run dev`,
  starting: "\nStarting your site. Your browser opens its admin, where you add a passkey to sign in with.",
  later: (dir, pm) => `\nYour site is ready. To start it:\n\n  cd ${dir}\n  ${pm} run dev`,
  again: (dir, pm) => `\nTo start your site again:\n\n  cd ${dir}\n  ${pm} run dev`,
};

/** The files of a new site. */
export function siteFiles(name) {
  return {
    "package.json": `${JSON.stringify(
      {
        name,
        private: true,
        type: "module",
        scripts: {
          dev: "contentflurry dev --open",
          start: "contentflurry start",
          doctor: "contentflurry doctor",
        },
        dependencies: { contentflurry: version },
        engines: { node: ">=24.11" },
      },
      null,
      2,
    )}\n`,
    "contentflurry.config.ts": `// Your site's settings. Guide: https://contentflurry.com/guides/your-first-site
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  // A built-in theme, or a folder of your own such as "./theme".
  theme: "@contentflurry/theme-editorial",
  plugins: [],
  content: {},
};
`,
    // So a code editor can suggest and check while someone writes a plugin or a theme.
    "tsconfig.json": `{
  "extends": "contentflurry/tsconfig.json",
  "include": ["contentflurry.config.ts", "contentflurry-types.d.ts", "plugins", "theme"]
}
`,
    "server.js": `// For hosts that start a site by running one file. On your own computer, use: npm run dev
import { main } from "contentflurry";

// No top-level await: some hosts, Hostinger's among them, load this file with require().
main(["start", import.meta.dirname], process.env, process.version).then((code) => process.exit(code));
`,
    // What AI agents read first. Claude Code looks for CLAUDE.md, and the others for AGENTS.md.
    "AGENTS.md": `# This is a ContentFlurry site

ContentFlurry is newer than what you learned, so read its docs before you write code. They're plain text:

- https://contentflurry.com/docs/for-ai-agents.md is written for you: build the site, fill it and put it online. Read all of it first.
- https://contentflurry.com/llms.txt lists every page, for themes, plugins, content types and the web API.

Download a page with \`curl\` and read it whole, since a summary leaves out what makes code work.

## Where things are

- \`contentflurry.config.ts\`: the theme, the plugins and the content types. Restart the site after changing it.
- \`theme/\` and \`plugins/\`: how the site looks and what it can do. Make them with \`npx contentflurry new theme starter\` and \`npx contentflurry new plugin my-plugin\`.
- \`data/\`: what people wrote, their images and who may sign in. Never edit, publish, commit or delete it.

## Rules

- Before showing or publishing a change, run \`npx contentflurry theme test\` and \`npx contentflurry plugin test\`.
- Plugins and themes run in a sandbox, without files, network or npm packages. The docs have a way for each need, so don't work around it.
- Write content through the web API with a key, never in the database file.
- Never show or commit \`.env\`, keys, secrets or sign-in links.
- Ask before putting anything online, deleting something or approving a plugin for the owner.
`,
    "CLAUDE.md": "@AGENTS.md\n",
    // data/ holds people's names, sign-ins and drafts, so it must never end up in a public repository.
    ".gitignore": "node_modules/\ndata/\ndist/\n.env\n.env.*\n",
  };
}

/** A folder name as a package name: lower case, with only characters npm allows. */
export const packageName = (dir) =>
  basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "my-site";

/** Whichever package manager started this one, since that's the one the person has. */
export const packageManager = (agent = "") => /^(pnpm|yarn|bun)\//.exec(agent)?.[1] ?? "npm";

export async function create(argv, { nodeVersion, agent, ask, run, out }) {
  const [major, minor] = nodeVersion.replace(/^v/, "").split(".").map(Number);
  if (argv.includes("--help") || argv.includes("-h")) {
    out(messages.help);
    return 0;
  }
  if (major < minNode[0] || (major === minNode[0] && minor < minNode[1])) {
    out(messages.oldNode(nodeVersion));
    return 1;
  }
  const unknown = argv.find((a) => a.startsWith("-") && a !== "--no-start");
  if (unknown) {
    out(`${messages.unknown(unknown)}\n\n${messages.help}`);
    return 1;
  }
  const folder =
    argv.find((a) => !a.startsWith("-")) ?? ((await ask(messages.ask)).trim() || "my-site");
  const dir = resolve(folder);
  // A folder made just for this may have what git, the computer, an editor or an AI agent keeps in it.
  const theirs = [".git", ".DS_Store", ".claude", ".cursor", ".vscode", ".idea"];
  if (existsSync(dir) && readdirSync(dir).some((f) => !theirs.includes(f))) {
    out(messages.notEmpty(dir));
    return 1;
  }
  out(messages.making(dir));
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(siteFiles(packageName(dir))))
    writeFileSync(join(dir, file), text);

  const pm = packageManager(agent);
  const shown = /\s/.test(folder) ? `"${folder}"` : folder;
  out(messages.installing);
  if (run(pm, ["install"], dir) !== 0) {
    out(messages.installFailed(shown, pm));
    return 1;
  }
  if (argv.includes("--no-start")) {
    out(messages.later(shown, pm));
    return 0;
  }
  out(messages.starting);
  run(pm, ["run", "dev"], dir);
  out(messages.again(shown, pm));
  return 0;
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // Ctrl+C stops the site, which this waits for, so the last message can still be shown.
  process.on("SIGINT", () => {});
  process.exitCode = await create(process.argv.slice(2), {
    nodeVersion: process.version,
    agent: process.env.npm_config_user_agent,
    out: (line) => process.stdout.write(`${line}\n`),
    ask: async (question) => {
      if (!process.stdin.isTTY) return "";
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await rl.question(question);
      } finally {
        rl.close();
      }
    },
    // Through the shell, because npm is a .cmd file on Windows and pnpm can be a shell script.
    // Every word here is ours; the folder name goes in as the working directory.
    run: (command, args, cwd) =>
      spawnSync([command, ...args].join(" "), { cwd, stdio: "inherit", shell: true }).status,
  });
}
