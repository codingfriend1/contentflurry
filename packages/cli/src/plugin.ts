import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  builtInTypes,
  ContentFlurryError,
  isContentFlurryError,
  loadConfig,
  pluginKind,
} from "@contentflurry/core";
import { nearest } from "@contentflurry/errors";
import {
  describePermission,
  loadPlugin,
  riskOf,
  riskOfAll,
  typesNamed,
  worstFirst,
} from "@contentflurry/plugins";
import { t } from "./messages.ts";
import { configName, editorSettings } from "./site-files.ts";

type Out = (line: string) => void;

/** A small plugin that works as it is: a form, a place to keep what's sent, and a thank-you. */
const starter = (name: string) => {
  return {
    "plugin.tsx": `import { definePlugin, f } from "@contentflurry/plugin-sdk";

// Guide: https://contentflurry.com/docs/first-plugin
export default definePlugin({
  name: "${name}",
  version: "1.0.0",
  // The owner reads this before approving the plugin. Say what it does in one plain sentence.
  description: "Adds a small form to the bottom of every page and keeps the notes people send.",

  // What it keeps, private. It's what visitors sent, so the plugin manages it: people read it under
  // Plugins in the admin, and don't edit it.
  content: {
    note: {
      managedBy: "plugin",
      titleField: "message",
      fields: { message: f.text({ required: true, multiline: true }) },
    },
  },

  // What the owner can change under Plugins in the admin. It comes to each function below as options.
  settings: {
    label: f.text({ label: "Text above the box", default: "Leave a note", required: true }),
  },

  // What it shows. The owner can move it to any place the theme has, or hide it.
  widgets: {
    form: {
      areas: ["footer", "*"],
      render: ({ options, actions }) => (
        <form action={actions.send} method="post">
          <label for="${name}-message">{options.label}</label>
          <textarea id="${name}-message" name="message" required />
          <button type="submit">Send</button>
        </form>
      ),
    },
  },

  // What visitors can do. The form above sends to this one.
  actions: {
    send: async ({ req, content }) => {
      const message = (req.form().message ?? "").trim().slice(0, 1000);
      if (!message) return { message: "Please write something first." };
      await content.${pluginKind(name, "note")}.create({ message });
      return { message: "Thank you! Your note was sent." };
    },
  },
});
`,
    // For sharing it on npm. Nothing is published until its author runs `npm publish`.
    "package.json": `${JSON.stringify(
      {
        name: `contentflurry-plugin-${name}`,
        version: "1.0.0",
        description:
          "Adds a small form to the bottom of every page and keeps the notes people send.",
        keywords: ["contentflurry-plugin"],
        type: "module",
        releases: [{ version: "1.0.0", changes: ["The first version."] }],
      },
      null,
      2,
    )}\n`,
    "plugin.test.ts": `import { assert, test, testPlugin } from "contentflurry/testing";

// Run with: npx contentflurry plugin test ${name}

test("shows the form", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  assert.match(await plugin.widget("form"), /Leave a note/);
});

test("uses the owner's own words", async () => {
  const plugin = await testPlugin(import.meta.dirname, { settings: { label: "Say hello" } });
  assert.match(await plugin.widget("form"), /Say hello/);
});

test("keeps a note and says thank you", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  const answer = await plugin.action("send", { message: "Hello" });
  assert.deepEqual(answer, { message: "Thank you! Your note was sent." });
  assert.deepEqual(plugin.stored("note"), [{ message: "Hello" }]);
});

test("doesn't keep an empty note", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  await plugin.action("send", { message: " " });
  assert.deepEqual(plugin.stored("note"), []);
});
`,
  };
};

/** The config with the plugin in its list, or null when it isn't written in the usual way. */
export function withPlugin(config: string, entry: string): string | null {
  const lists = [...config.matchAll(/^([^\S\n]*plugins:\s*\[)([^\][]*)\]/gm)];
  const [list] = lists;
  // A comment inside the list could swallow what's added.
  if (lists.length !== 1 || !list || /\/[/*]/.test(list[2] ?? "")) return null;
  const [all, start = "", inside = ""] = list;
  const items = inside.trim().replace(/,$/, "");
  const text = items
    ? `${start}${items}, ${JSON.stringify(entry)}]`
    : `${start}${JSON.stringify(entry)}]`;
  return config.slice(0, list.index) + text + config.slice(list.index + all.length);
}

export function newPlugin(siteDir: string, name: string, out: Out): void {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name)) throw new ContentFlurryError("CF-CLI004", { name });
  const config = join(resolve(siteDir), configName);
  if (!existsSync(config)) throw new ContentFlurryError("CF-CFG001", { dir: resolve(siteDir) });
  const entry = `./plugins/${name}`;
  const dir = resolve(siteDir, entry);
  if (existsSync(dir)) throw new ContentFlurryError("CF-CLI005", { dir: entry });
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(starter(name))) writeFileSync(join(dir, file), text);
  editorSettings(resolve(siteDir));
  const changed = withPlugin(readFileSync(config, "utf8"), entry);
  if (changed) writeFileSync(config, changed);
  out(
    t("pluginMade", {
      folder: `plugins/${name}`,
      name,
      added: changed ? t("pluginAdded") : t("pluginAddYourself", { entry }),
    }),
  );
}

/** The version npm would publish a plugin as, when it has a package.json that gives one. */
function packageVersion(dir: string): string | null {
  try {
    const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      version?: unknown;
      private?: unknown;
    };
    return typeof json.version === "string" && json.private !== true ? json.version : null;
  } catch {
    return null;
  }
}

/** Test files of a plugin, by full path. */
function testFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.test\.(ts|js|mjs)$/.test(f) && !/(^|[\\/])node_modules[\\/]/.test(f))
    .map((f) => join(dir, f));
}

/** Load each plugin as the site would, then run its tests. Returns the command's exit code. */
export async function testPlugins(siteDir: string, name: string, out: Out): Promise<number> {
  const site = resolve(siteDir);
  const entries = name
    ? [`./plugins/${name}`]
    : (await loadConfig(site)).plugins.filter((p) => p.startsWith("."));
  if (name && !existsSync(join(site, "plugins", name)))
    throw new ContentFlurryError("CF-CLI006", { dir: `plugins/${name}`, name });
  if (!entries.length) {
    out(t("pluginNone"));
    return 0;
  }
  let ok = true;
  const tests: string[] = [];
  const names = new Map<string, string>();
  for (const entry of entries) {
    const dir = resolve(site, entry);
    let version = "";
    try {
      const { info } = await loadPlugin(dir);
      version = info.version;
      const other = names.get(info.name);
      if (other) throw new ContentFlurryError("CF-PLG015", { dir: entry, name: info.name, other });
      names.set(info.name, entry);
      const asks = worstFirst(info.permissions.map((p) => ({ p, ...riskOf(p) })));
      out(
        `[${t("checkPassed")}] ${t("pluginLoads", {
          name: info.name,
          version: info.version,
          asks: asks.length
            ? `${t("pluginAsks", { risk: riskOfAll(asks) })}${asks.map(({ p, risk }) => `\n    ${risk.padEnd(6)}  ${describePermission(p)}`).join("")}`
            : t("pluginAsksNothing"),
        })}`,
      );
      // Owners can make kinds of their own, so only a name that looks like a slip is pointed out.
      const known = [...Object.keys(builtInTypes), ...Object.keys(info.types)];
      for (const type of typesNamed(info.permissions)) {
        const near = known.includes(type) ? undefined : nearest(type, known);
        if (near) out(`[${t("checkWarned")}] ${t("pluginTypeSlip", { type, near })}`);
      }
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      out(`[${t("checkFailed")}] ${err.code}: ${err.message}\n    ${t("fixLabel")}: ${err.fix}`);
      ok = false;
      continue;
    }
    const published = packageVersion(dir);
    if (published && published !== version) {
      out(
        `[${t("checkFailed")}] ${t("pluginVersionsDiffer", { folder: `plugins/${basename(dir)}`, published, version })}`,
      );
      ok = false;
    }
    const files = testFiles(dir);
    if (!files.length) out(t("pluginNoTests", { folder: `plugins/${basename(dir)}` }));
    tests.push(...files);
  }
  if (tests.length) {
    const hook = new URL(
      `./testing-hook${import.meta.url.endsWith(".js") ? ".js" : ".ts"}`,
      import.meta.url,
    ).href;
    // Started from inside a test of ours, this would make Node.js report to that one instead.
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const run = spawnSync(
      process.execPath,
      ["--import", hook, "--test", "--test-reporter=spec", ...tests],
      { cwd: site, env, encoding: "utf8" },
    );
    out(`\n${`${run.stdout}${run.stderr}`.trimEnd()}\n`);
    if (run.status !== 0) ok = false;
  }
  out(t(ok ? "pluginTestsPassed" : "pluginTestsFailed"));
  return ok ? 0 : 1;
}
