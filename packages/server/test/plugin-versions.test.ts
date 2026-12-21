import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink } from "@contentflurry/admin";
import { createLogger, openDatabase, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const newsletter = fileURLToPath(new URL("../../testing/plugins/newsletter", import.meta.url));
const owner = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] } as const;
const agent = { id: "agent:claude", kind: "agent", name: "Claude", roles: ["claude"] } as const;

function siteDir() {
  const dir = mkdtempSync(join(tmpdir(), "cf-plugver-"));
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-editorial", plugins: [${JSON.stringify(newsletter)}] };\n`,
  );
  return dir;
}

const start = (dir: string) =>
  createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
  );

const hello = `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "hello",
  version: "1.0.0",
  description: "Says hello in the footer.",
  widgets: { hello: { areas: ["footer"], render: () => "Hello from a plugin Claude wrote" } },
});
`;

describe("plugin versions", () => {
  it("an agent changes a plugin; the owner switches, it survives a restart, and switching back works", async () => {
    const dir = siteDir();
    const site = await start(dir);
    site.broker.plugins.approve(
      owner,
      "newsletter",
      site.plugins.status("newsletter").plugin.info.permissions,
    );
    expect(await (await site.app.request("/")).text()).toContain("Get new articles by email");

    const plugin = site.pluginVersions.sources("newsletter")["plugin.tsx"] ?? "";
    const { id } = await site.pluginVersions.propose(
      agent,
      "newsletter",
      { "plugin.tsx": plugin.replace("Get new articles by email", "Join the list") },
      "Shorter heading",
    );
    // Proposed is not live, and an agent can't switch.
    expect(await (await site.app.request("/")).text()).toContain("Get new articles by email");
    await expect(site.broker.extensions.use(agent, "plugin", "newsletter", id)).rejects.toThrow(
      /not allowed|role doesn't open/,
    );

    await site.broker.extensions.use(owner, "plugin", "newsletter", id);
    expect(await (await site.app.request("/")).text()).toContain("Join the list");

    const again = await start(dir);
    expect(await (await again.app.request("/")).text()).toContain("Join the list");
    await again.broker.extensions.use(owner, "plugin", "newsletter", null);
    expect(await (await again.app.request("/")).text()).toContain("Get new articles by email");
  });

  it("says which plugins that are on stopped working, for an update to go back", async () => {
    const dir = siteDir();
    const site = await start(dir);
    const add = async (name: string, more = "") => {
      const text = hello
        .replace('name: "hello"', `name: "${name}"`)
        .replace("widgets:", `${more}widgets:`);
      const { id } = await site.pluginVersions.propose(agent, name, { "plugin.ts": text }, "Add");
      await site.broker.extensions.use(owner, "plugin", name, id);
      site.broker.plugins.approve(owner, name, site.plugins.status(name).plugin.info.permissions);
    };
    for (const name of ["old-way", "wants-more", "was-off"]) await add(name);
    site.broker.plugins.turnOff(owner, "was-off");
    expect(site.broken()).toEqual([]);
    site.close();

    // The same plugins, as a version that no longer takes how two were written sees them.
    const db = openDatabase(join(dir, "data/site.db"));
    const change = (name: string, from: string, to: string) =>
      db
        .prepare("UPDATE extension_versions SET files = replace(files, ?, ?) WHERE name = ?")
        .run(from, to, name);
    for (const name of ["old-way", "was-off"]) change(name, "widgets:", "gadgets: {}, widgets:");
    change(
      "wants-more",
      "widgets:",
      "permissions: [{ can: ['see'], tables: ['posts'] }], widgets:",
    );
    db.close();
    const next = await start(dir);
    expect(
      next.broken().map(({ what, why }) => [what, why.includes("gadgets") ? "gadgets" : why]),
    ).toEqual([
      ["the plugin “old-way”", "gadgets"],
      ["the plugin “wants-more”", "it would stop until you approve it again"],
    ]);
    next.close();
  });

  it("a new plugin from an agent waits for the owner to install and approve it", async () => {
    const site = await start(siteDir());
    const { id, permissions } = await site.pluginVersions.propose(
      agent,
      "hello",
      { "plugin.ts": hello },
      "Say hello",
    );
    expect(permissions).toEqual([]);
    expect(site.plugins.has("hello")).toBe(false);
    const link = new URL(createLoginLink(site.secret, "http://localhost"));
    const cookie =
      (await site.app.request(link.pathname + link.search)).headers
        .get("set-cookie")
        ?.split(";")[0] ?? "";
    const pluginsPage = await (
      await site.app.request("/admin/plugins", { headers: { cookie } })
    ).text();
    expect(pluginsPage).toContain("New from Claude");
    expect(pluginsPage).toContain("Say hello");
    const code = await (
      await site.app.request(`/admin/plugins/versions/${id}`, { headers: { cookie } })
    ).text();
    expect(code).toContain("Hello from a plugin Claude wrote");
    expect(code).toContain("&quot;@contentflurry/plugin-sdk&quot;");
    await site.broker.extensions.use(owner, "plugin", "hello", id);
    expect(await (await site.app.request("/")).text()).not.toContain("Hello from a plugin");
    site.broker.plugins.approve(owner, "hello", []);
    expect(await (await site.app.request("/")).text()).toContain(
      "Hello from a plugin Claude wrote",
    );
  });

  it("refuses source that doesn't load, names another plugin, or reaches outside", async () => {
    const site = await start(siteDir());
    const p = site.pluginVersions;
    await expect(
      p.propose(agent, "hello", { "plugin.ts": "export default {" }, "Broken"),
    ).rejects.toThrow(/CF-PLG001|load/);
    await expect(p.propose(agent, "other", { "plugin.ts": hello }, "Wrong name")).rejects.toThrow(
      /named "hello"/,
    );
    await expect(p.propose(agent, "hello", { "../x.ts": "x" }, "Escape")).rejects.toThrow(
      /can't be part of a plugin/,
    );
    expect(site.broker.extensions.find(owner, "plugin")).toEqual([]);
  });
});
