import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger, readEnv } from "@contentflurry/core";
import { createSite, type FolderChange } from "@contentflurry/server";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error: the installer is plain JavaScript
import { siteFiles } from "../../create-contentflurry/index.js";
import { main } from "../src/index.ts";
import { withPlugin } from "../src/plugin.ts";

const owner = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] } as const;

function siteDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-new-plugin-"));
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
  // Vitest reads the tsconfig.json a plugin comes with, which extends one in the installed package.
  mkdirSync(join(dir, "node_modules/contentflurry"), { recursive: true });
  writeFileSync(join(dir, "node_modules/contentflurry/tsconfig.json"), "{}");
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-starter",
  plugins: [],
  content: {},
};
`,
  );
  return dir;
}

async function run(...argv: string[]) {
  const lines: string[] = [];
  const code = await main(argv, {}, "v24.23.0", (l) => lines.push(l));
  return { code, output: lines.join("\n") };
}

describe("contentflurry new plugin", () => {
  it("makes a plugin whose own test passes, and adds it to the site", async () => {
    const dir = siteDir();
    const made = await run("new", "plugin", "guest-book", dir);
    expect(made.code).toBe(0);
    expect(made.output).toContain("It's in your contentflurry.config.ts too.");
    expect(readFileSync(join(dir, "contentflurry.config.ts"), "utf8")).toContain(
      'plugins: ["./plugins/guest-book"],',
    );
    const tested = await run("plugin", "test", "", dir);
    expect(tested.output).toContain("guest-book 1.0.0 loads");
    expect(tested.output).toContain("keeps a note and says thank you");
    expect(tested.code).toBe(0);

    // npm and the plugin have to agree on its version.
    const json = join(dir, "plugins/guest-book/package.json");
    const text = readFileSync(json, "utf8");
    writeFileSync(json, text.replace('"version": "1.0.0"', '"version": "1.1.0"'));
    const differs = await run("plugin", "test", "", dir);
    expect(differs.code).toBe(1);
    expect(differs.output).toContain("says version 1.1.0, but the plugin says 1.0.0");
    writeFileSync(json, text);

    expect(readFileSync(join(dir, "tsconfig.json"), "utf8")).toBe(
      siteFiles("any")["tsconfig.json"],
    );

    const again = await run("new", "plugin", "guest-book", dir);
    expect(again).toMatchObject({ code: 1, output: expect.stringContaining("already exists") });
  });

  it("refuses a name that can't work, before making anything", async () => {
    const dir = siteDir();
    for (const name of ["../up", "Guest", "1st"]) {
      const { code, output } = await run("new", "plugin", name, dir);
      expect(code).toBe(1);
      expect(output).toContain("CF-CLI004");
    }
    expect(existsSync(join(dir, "plugins"))).toBe(false);
  });

  it("only changes a plugin list it understands", () => {
    expect(withPlugin('  plugins: ["./a"],\n', "./b")).toBe('  plugins: ["./a", "./b"],\n');
    expect(withPlugin('  plugins: [\n    "./a",\n  ],\n', "./b")).toBe(
      '  plugins: ["./a", "./b"],\n',
    );
    expect(withPlugin('  plugins: [\n    "./a", // mine\n  ],\n', "./b")).toBeNull();
    expect(withPlugin("  // plugins: []\n", "./b")).toBeNull();
    expect(withPlugin("  plugins: list,\n", "./b")).toBeNull();
  });
});

describe("contentflurry plugin test", () => {
  it("fails when a test fails or a plugin doesn't load, and says why", async () => {
    const dir = siteDir();
    await run("new", "plugin", "notes", dir);
    const file = join(dir, "plugins/notes/plugin.tsx");
    const good = readFileSync(file, "utf8");
    writeFileSync(file, good.replace("await content.plugins.notes.note.create({ message });", ""));
    const failing = await run("plugin", "test", "notes", dir);
    expect(failing.code).toBe(1);
    expect(failing.output).toContain("keeps a note and says thank you");
    writeFileSync(
      file,
      good.replace("actions: {", 'events: { "post.published": () => {} }, actions: {'),
    );
    expect((await run("plugin", "test", "notes", dir)).output).toContain("Did you mean `posts`?");
    writeFileSync(file, good.replace("send: async", 'send: "sned", sent: async'));
    const broken = await run("plugin", "test", "notes", dir);
    expect(broken.code).toBe(1);
    expect(broken.output).toContain("actions.send");
    expect((await run("plugin", "test", "nothing", dir)).output).toContain("CF-CLI006");
  });
});

describe("contentflurry dev", () => {
  it("uses a plugin's changes as they're saved, and keeps the last one that works", async () => {
    const dir = siteDir();
    await run("new", "plugin", "notes", dir);
    const changes: FolderChange[] = [];
    const log = createLogger({ level: "error", sink: () => {} });
    const site = await createSite(
      dir,
      readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
      log,
      {
        noConfirm: true,
        onFolderChange: (change) => changes.push(change),
      },
    );
    try {
      site.broker.plugins.approve(site.broker.principal(owner), "notes", []);
      const home = async () => (await site.app.request("/")).text();
      expect(await home()).toContain("Leave a note");
      const file = join(dir, "plugins/notes/plugin.tsx");
      const text = readFileSync(file, "utf8");

      writeFileSync(file, text.replace('"Leave a note"', '"Say hello"'));
      await vi.waitFor(
        () => expect(changes).toContainEqual({ kind: "used", name: "notes" }),
        10_000,
      );
      expect(await home()).toContain("Say hello");

      writeFileSync(file, text.replace("actions: {", "actions: {{"));
      await vi.waitFor(() => expect(changes.at(-1)?.kind).toBe("problem"), 10_000);
      expect(changes.at(-1)).toMatchObject({
        message: expect.stringContaining("plugin.tsx, line"),
      });
      expect(await home()).toContain("Say hello");

      // It asks for more than was approved, so it stops until the owner agrees.
      writeFileSync(
        file,
        text.replace(
          'version: "1.0.0",',
          'version: "1.0.0",\n  permissions: [{ can: ["see"], tables: ["posts"] }],',
        ),
      );
      await vi.waitFor(() => expect(changes.at(-1)?.kind).toBe("waiting"), 10_000);
      expect(await home()).not.toContain("Leave a note");
    } finally {
      site.close();
    }
  });
});
