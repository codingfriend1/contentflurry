import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { openDatabase } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { packageFrom } from "../src/extensions/npm.ts";
import { readTar } from "../src/extensions/tar.ts";
import type { SiteOptions } from "../src/index.ts";
import { entry, openWithNpm, signed } from "./npm-registry.ts";

const pkg = "contentflurry-plugin-waves";

const source = (over: { version?: string; text?: string; more?: string; content?: string } = {}) =>
  `import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "waves",
  version: "${over.version ?? "1.0.0"}",
  description: "Waves at everyone.",
  content: { ${over.content ?? 'note: { titleField: "text", fields: { text: f.text() } }'} },
  ${over.more ?? ""}
  widgets: { wave: { areas: ["footer"], render: () => "${over.text ?? "A friendly wave"}" } },
});
`;

async function open(options?: SiteOptions) {
  const s = await openWithNpm(options);
  const publish = (version: string, over: Parameters<typeof source>[0] = {}, extra = {}) =>
    s.npm.set(pkg, { version, files: { "plugin.ts": source({ version, ...over }) }, ...extra });
  const add = async (version = "1.0.0") => {
    await s.post("/admin/plugins/npm/look", { package: pkg });
    return s.post("/admin/plugins/npm/add", { package: pkg, version });
  };
  return { ...s, publish, add };
}

describe("plugins from npm", () => {
  it("shows what a plugin does and who made it, then adds exactly that", async () => {
    const s = await open();
    s.publish("1.0.0");
    const found = await s.post("/admin/plugins/npm/look", {
      package: `https://www.npmjs.com/package/${pkg}`,
    });
    const page = await s.look(found.headers.get("location") ?? "");
    for (const text of [
      "Waves at everyone.",
      "ada",
      "MIT",
      "https://github.com/ada/waves",
      "waves note",
    ])
      expect(page).toContain(text);
    expect(page).not.toContain("ada@example.com");
    expect(page).toContain("ContentFlurry didn't check this plugin");
    expect(await s.home()).not.toContain("A friendly wave");
    expect(s.asked).toEqual([
      `https://registry.npmjs.org/${pkg}/latest`,
      `https://registry.npmjs.org/${pkg}/-/${pkg}-1.0.0.tgz`,
    ]);

    // A newer one came out in between: what's added is still what was shown.
    s.publish("1.1.0", { text: "Something else" });
    const added = await s.post("/admin/plugins/npm/add", { package: pkg, version: "1.0.0" });
    expect(added.headers.get("location")).toContain("done=added&plugin=waves");
    expect(await s.home()).toContain("A friendly wave");
    expect(await s.look("/admin/plugins")).toContain(`https://www.npmjs.com/package/${pkg}`);
  });

  it("refuses a version that wasn't the one shown", async () => {
    const s = await open();
    s.publish("1.0.0");
    const res = await s.add("0.9.0");
    expect(await res.text()).toContain("CF-EXT004");
    expect(await s.home()).not.toContain("A friendly wave");
  });

  it("finds a new version, updates to it and goes back", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    const check = () => s.post("/admin/plugins/npm/check", { plugin: "waves" });
    expect(await s.look((await check()).headers.get("location") ?? "")).toContain("up to date");
    s.publish(
      "1.1.0",
      { text: "A bigger wave", more: 'permissions: [{ can: ["email"], tables: ["owner"] }],' },
      { manifest: { releases: [{ version: "1.1.0", changes: ["Waves harder."] }] } },
    );
    const told = await s.look((await check()).headers.get("location") ?? "");
    expect(told).toContain("Version 1.1.0");
    const page = await s.look("/admin/plugins/update/waves");
    expect(page).toContain("Waves harder.");
    expect(page).toContain("Send email to you, the site owner");

    // npm moved on while the page was open.
    const stale = await s.post("/admin/plugins/update/waves", { version: "1.0.5" });
    expect(await stale.text()).toContain("CF-EXT004");
    await s.post("/admin/plugins/update/waves", {
      version: "1.1.0",
      permission: "people:email:owner",
    });
    expect(await s.home()).toContain("A bigger wave");

    const list = await s.look("/admin/plugins");
    const before = /name="version" value="([^"]+)" aria-label="Go back/.exec(list)?.[1] ?? "";
    await s.post("/admin/plugins/waves/use", { version: before });
    expect(await s.home()).toContain("A friendly wave");
  });

  it("looks for new versions with the daily check", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    s.publish("1.2.0");
    await s.post("/admin/updates/now", {});
    expect(await s.look("/admin/plugins")).toContain("Version 1.2.0");
  });

  it.each([
    [
      "isn't what was published",
      { integrity: `sha512-${"A".repeat(86)}==` },
      /isn't what npm says/,
    ],
    ["npm hasn't signed", { signatures: [] }, /signature on it is missing or wrong/],
    [
      "npm signed for another package",
      { signatures: signed("other", "1.0.0", "sha512-x") },
      /wrong/,
    ],
    ["has an unknown key", { signatures: [{ keyid: "SHA256:x", sig: "AA==" }] }, /doesn't know/],
    ["has no plugin in it", { files: { "index.js": "" } }, /no plugin\.ts/],
    ["has another version inside", { version: "2.0.0" }, /the plugin says it's 1\.0\.0/],
    ["isn't finished", { version: "2.0.0-beta.1" }, /finished one/],
    ["doesn't load", { files: { "plugin.ts": "throw new Error('no')" } }, /doesn't load/],
    [
      "is too large",
      { files: { "plugin.ts": source(), "big.ts": `//${"x".repeat(600_000)}` } },
      /too large/,
    ],
    ["answers for another package", { manifest: { name: "other" } }, /wasn't about that package/],
  ])("refuses a package that %s, and keeps what was typed", async (_, over, says) => {
    const s = await open();
    s.npm.set(pkg, { version: "1.0.0", files: { "plugin.ts": source() }, ...over });
    const res = await s.post("/admin/plugins/npm/look", { package: pkg });
    expect(res.status).toBe(400);
    const page = (await res.text()).replaceAll("&#39;", "'");
    expect(page).toMatch(says);
    expect(page).toContain(`value="${pkg}"`);
    expect(s.broker.npm.get("plugin", pkg)).toBeNull();
  });

  it("says when there's no such package, or the name can't be one", async () => {
    const s = await open();
    expect(await (await s.post("/admin/plugins/npm/look", { package: pkg })).text()).toContain(
      "no such package",
    );
    const asked = s.asked.length;
    const bad = await s.post("/admin/plugins/npm/look", { package: "../../etc/passwd" });
    expect(await bad.text()).toContain("CF-EXT001");
    expect(s.asked.length).toBe(asked);
  });

  it("never gives a plugin what another one collected", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    const owner = s.broker.principal(ownerPrincipal);
    s.broker.createDraft(owner, "plugins.waves.note", { text: "private" });
    await s.post("/admin/plugins/waves/remove", {});

    // Someone else's package with the same plugin name.
    s.npm.set("waves-too", { version: "1.0.0", files: { "plugin.ts": source() } });
    await s.post("/admin/plugins/npm/look", { package: "waves-too" });
    expect(await s.look("/admin/plugins/npm/look?package=waves-too")).toContain("can't be added");
    const res = await s.post("/admin/plugins/npm/add", { package: "waves-too", version: "1.0.0" });
    expect(await res.text()).toContain("CF-PLG006");

    // The one that collected it may come back.
    expect((await s.add()).headers.get("location")).toContain("done=added");
  });

  it("lists its content where managedBy says, whether or not it's published", async () => {
    const s = await open();
    const fields =
      'titleField: "text", fields: { text: f.text(), slug: f.slug({ from: "text", unique: true, required: true }) }';
    s.publish("1.0.0", {
      content: `kept: { ${fields} },
        sent: { managedBy: "plugin", ${fields} },
        page: { route: "/waves/:slug", ${fields} },
        brought: { managedBy: "plugin", route: "/brought/:slug", ${fields} }`,
    });
    await s.post("/admin/plugins/npm/look", { package: pkg });
    const offer = await s.look(`/admin/plugins/npm/look?package=${pkg}`);
    expect(offer).toContain("which you find under Plugins");
    expect(offer).toContain("which you find under Content");
    await s.add();
    const lists = (html: string) =>
      [
        ...new Set(
          [...html.matchAll(/\/admin\/content\/plugins\.waves\.(\w+)"/g)].map((m) => m[1]),
        ),
      ].sort();
    expect(lists(await s.look("/admin/area/content"))).toEqual(["kept", "page"]);
    expect(lists(await s.look("/admin/plugins"))).toEqual(["brought", "sent"]);

    // People add and change what's managed in the admin, private or not.
    const kept = "plugins.waves.kept";
    expect(await s.look(`/admin/new/${kept}`)).not.toContain("Save draft");
    await s.post(`/admin/save/${kept}`, { text: "A swell" });
    const owner = s.broker.principal(ownerPrincipal);
    const [item] = s.broker.find(owner, kept, { drafts: true });
    expect(item?.data.text).toBe("A swell");
    await s.post(`/admin/save/${kept}`, { _id: item?.id ?? "", text: "A bigger swell" });
    const list = await s.look(`/admin/content/${kept}`);
    expect(list).toContain("A bigger swell");
    expect(list).toContain(`/admin/collected/${kept}.csv`);
    expect(list).not.toContain("Unpublish");
    // It's still private: plugins' and agents' wildcards leave it out.
    expect(s.broker.isCollected(kept)).toBe(true);

    // What the plugin manages has no form, even when it's published.
    for (const name of ["sent", "brought"]) {
      const type = `plugins.waves.${name}`;
      const { id } = s.broker.createDraft(owner, type, { text: "From far away" });
      const seen = await s.look(`/admin/content/${type}`);
      expect(seen).toContain("From far away");
      expect(seen).not.toContain(`/admin/new/${type}`);
      expect((await s.page(`/admin/new/${type}`)).status).toBe(404);
      expect((await s.page(`/admin/edit/${id}`)).headers.get("location")).toBe(
        `/admin/content/${type}`,
      );
      const saved = await s.post(`/admin/save/${type}`, { _id: id, text: "Changed" });
      expect(saved.status).toBe(404);
      expect(await s.look(`/admin/collected/${type}.csv`)).toContain("From far away");
    }
  });

  it("gives one from before 0.24.0 what it kept, when its package has a version that runs here", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    const db = openDatabase(join(s.dir, "data/site.db"));
    const owner = s.broker.principal(ownerPrincipal);
    const { id } = s.broker.createDraft(owner, "plugins.waves.note", { text: "private" });
    // As a site has it that comes from 0.23.0, as content with versions.
    db.exec("DROP TABLE kind_plugins__waves__note");
    const at = new Date().toISOString();
    db.documents.add({
      id,
      type: "waves_note",
      locale: "en",
      status: "draft",
      draftVersionId: id,
      createdBy: owner.id,
      createdAt: at,
      updatedAt: at,
    });
    db.versions.add({
      id,
      documentId: id,
      data: { text: "private" },
      createdBy: owner.id,
      createdAt: at,
    });
    const old = source().replace("content: { note:", "types: { waves_note:");
    db.extensionVersions.find({ name: "waves" }).set({ files: { "plugin.ts": old } });
    await s.post("/admin/plugins/waves/remove", {});
    expect(db.documents.find({ type: "waves_note" }).count()).toBe(1);

    s.npm.set("waves-too", {
      version: "1.1.0",
      files: { "plugin.ts": source({ version: "1.1.0" }) },
    });
    await s.post("/admin/plugins/npm/look", { package: "waves-too" });
    expect(await s.look("/admin/plugins/npm/look?package=waves-too")).toContain("can't be added");

    s.publish("1.1.0");
    expect((await s.add("1.1.0")).headers.get("location")).toContain("done=added");
    expect(s.broker.get(owner, id, { drafts: true }).type).toBe("plugins.waves.note");
    db.close();
  });

  it("can't take the name of a plugin that comes with ContentFlurry, or a type the site has", async () => {
    const s = await open();
    const text = source()
      .replace('name: "waves"', 'name: "contact"')
      .replaceAll("plugins.waves.note", "contact_note");
    s.npm.set(pkg, { version: "1.0.0", files: { "plugin.ts": text } });
    await s.post("/admin/plugins/npm/look", { package: pkg });
    expect(await s.look(`/admin/plugins/npm/look?package=${pkg}`)).toContain(
      "comes with ContentFlurry",
    );
  });

  it("is for people, and only where ContentFlurry itself comes from npm", async () => {
    const s = await open();
    const claude = {
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    } as const;
    expect(() => s.broker.npm.checkMayLook(claude)).toThrow(
      /Not allowed to look for themes and plugins on npm: only a person can/,
    );
    expect(await s.look("/admin/plugins")).toContain("Add a plugin from npm");
    const demo = await open({});
    expect(await demo.look("/admin/plugins")).not.toContain("Add a plugin from npm");
    expect((await demo.post("/admin/plugins/npm/look", { package: pkg })).status).toBe(404);
    expect(demo.asked).toEqual([]);
  });
});

describe("a package's name", () => {
  it.each([
    ["  contentflurry-plugin-x ", "contentflurry-plugin-x"],
    ["npm install @ada/waves", "@ada/waves"],
    ["@ada/waves@1.2.0", "@ada/waves"],
    ["waves@latest", "waves"],
    ["https://www.npmjs.com/package/@ada/waves/v/1.2.0?x=1", "@ada/waves"],
  ])("reads %s", (typed, name) => expect(packageFrom(typed, "plugin")).toBe(name));
  it.each(["", "..", "a/b/c", "Waves!", "https://evil.example/x", "@ada"])("refuses %j", (typed) =>
    expect(() => packageFrom(typed, "plugin")).toThrow(/npm package/),
  );
});

describe("reading an archive", () => {
  it("keeps files with long names and leaves out links", () => {
    const long = `package/${"a".repeat(120)}.ts`;
    const body = ` path=${long}\n`;
    const record = `${body.length + 3}${body}`;
    const tar = Buffer.concat([
      entry("PaxHeader", record, "x"),
      entry("short", "long"),
      entry("package/link.ts", "", "2"),
      entry("package/plugin.ts", "hi"),
      Buffer.alloc(1024),
    ]);
    const files = readTar(tar);
    expect([...files.keys()]).toEqual([long, "package/plugin.ts"]);
    expect(files.get("package/plugin.ts")?.toString()).toBe("hi");
  });
  it("refuses one that's cut off", () => {
    expect(() => readTar(entry("package/plugin.ts", "x".repeat(900)).subarray(0, 700))).toThrow(
      /damaged/,
    );
  });
});
