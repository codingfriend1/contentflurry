import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { expect, it } from "vitest";
import { createSite, type FolderChange, type SiteOptions } from "../src/index.ts";

const source = (name: string, says: string) =>
  `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({ name: "${name}", version: "1.0.0", description: "${says}" });`;

function siteWith(folders: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "cf-names-"));
  const write = (folder: string, text: string) => {
    mkdirSync(join(dir, "plugins", folder), { recursive: true });
    writeFileSync(join(dir, "plugins", folder, "plugin.ts"), text);
  };
  for (const [folder, text] of Object.entries(folders)) write(folder, text);
  const entries = Object.keys(folders).map((f) => `./plugins/${f}`);
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ${JSON.stringify(entries)} };\n`,
  );
  const problems: string[] = [];
  const open = (options: SiteOptions = {}) =>
    createSite(
      dir,
      readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
      createLogger({ sink: (line) => void problems.push(String(JSON.stringify(line))) }),
      options,
    );
  return { open, write, problems };
}
const inUse = (s: Awaited<ReturnType<typeof createSite>>) =>
  s.plugins.list().map((x) => `${x.plugin.info.name}: ${x.plugin.info.description}`);

it("keeps the first of two plugin folders with the same name, and says why", async () => {
  const { open, problems } = siteWith({ a: source("shop", "First"), b: source("shop", "Second") });
  const s = await open();
  expect(inUse(s)).toEqual(["shop: First"]);
  expect(problems.join()).toMatch(/already called “shop”/);
  s.close();
});

it.each([
  ["from npm", { package: "contentflurry-plugin-shop", version: "1.0.0" }],
  ["that comes with ContentFlurry", undefined],
])("keeps a plugin %s when a folder takes its name", async (from, npm) => {
  const { open, problems } = siteWith({ mine: source("shop", "Folder") });
  const s = await open();
  const owner = s.broker.principal(ownerPrincipal);
  const files = { "plugin.ts": source("shop", "Added") };
  const { id } = s.broker.extensions.create(owner, "plugin", {
    name: "shop",
    files,
    note: "Added",
    base: { name: "shop", files },
    ...(npm ? { source: npm } : {}),
  });
  await s.broker.extensions.use(owner, "plugin", "shop", id);
  s.close();
  const again = await open();
  expect(inUse(again)).toEqual(["shop: Added"]);
  expect(problems.join()).toContain(`${from} is already called “shop”`);
  expect(again.pluginVersions.hasFolder("shop")).toBe(false);
  again.close();
});

const films = (route: string) => `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({ name: "film", version: "1.0.0", description: "Films",
  types: { films: type.collection({ ${route} title: "title", fields: {
    title: f.text({ required: true }), slug: f.slug({ from: "title", unique: true, required: true }), year: f.text() } }) } });`;

it("gives a plugin a content type the site made before it, with what's in it", async () => {
  const { open, write, problems } = siteWith({ film: source("film", "Nothing yet") });
  const s = await open();
  const owner = s.broker.principal(ownerPrincipal);
  s.broker.kinds.create(owner, "Film");
  const { id } = s.broker.createDraft(owner, "films", { title: "Heat", slug: "heat" });
  s.broker.publish(owner, id);
  s.close();

  // It can't hide what has pages, and the site starts without it.
  write("film", films(""));
  const refused = await open();
  expect(refused.plugins.has("film")).toBe(false);
  expect(problems.join()).toContain("already has one with that name");
  expect(refused.broker.kinds.find(owner)).toEqual(["films"]);
  refused.close();

  write("film", films('route: "/movies/:slug",'));
  const used = await open();
  expect(used.plugins.has("film")).toBe(true);
  expect(used.broker.types.films?.fields).toHaveProperty("year");
  expect((await used.app.request("/films/heat")).status).toBe(200);
  used.close();
});

it("still uses a new version of a folder's own plugin", async () => {
  const { open, problems } = siteWith({ mine: source("shop", "Folder") });
  const s = await open();
  const owner = s.broker.principal(ownerPrincipal);
  const files = { "plugin.ts": source("shop", "Changed") };
  const { id } = s.broker.extensions.create(owner, "plugin", {
    name: "shop",
    files,
    note: "Changed",
  });
  await s.broker.extensions.use(owner, "plugin", "shop", id);
  s.close();
  const again = await open();
  expect(inUse(again)).toEqual(["shop: Changed"]);
  expect(again.pluginVersions.hasFolder("shop")).toBe(true);
  expect(problems.join()).not.toContain("already called");
  again.close();
});

it("doesn't let a folder take another's name while its author works on it", async () => {
  const { open, write } = siteWith({ a: source("shop", "Shop"), b: source("stock", "Stock") });
  const changes: FolderChange[] = [];
  const s = await open({ onFolderChange: (change) => void changes.push(change) });
  write("b", source("shop", "Taking over"));
  await expect
    .poll(() => changes.at(-1), { timeout: 5000 })
    .toMatchObject({ kind: "problem", message: expect.stringContaining("already called “shop”") });
  expect(inUse(s)).toEqual(["shop: Shop", "stock: Stock"]);
  s.close();
});
