import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Broker, openDatabase, type Principal } from "@contentflurry/core";
import { loadTheme, Renderer } from "@contentflurry/render";
import { markdownToDoc } from "@contentflurry/text";
import { beforeEach, describe, expect, it } from "vitest";
import {
  contentAsk,
  describePermission,
  loadPlugin,
  maxFailures,
  PluginHost,
  pluginTypes,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

function pluginDir(source: string, file = "plugin.ts"): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-plugin-"));
  writeFileSync(join(dir, file), source);
  return dir;
}

/** Reading posts, as the owner approves it. */
const readPosts = contentAsk({
  can: ["see"],
  tables: ["posts"],
  fields: ["all"],
  whose: "any",
  if: { published: true },
});
const asksPosts = '{ can: ["see"], tables: ["posts"] }';
/** A name the code only gives while it runs, so nobody can tell from reading it. */
const hidden = "const hidden = (name: string) => name as any;";

const manifest = (body: string, extra = "") => `
import { definePlugin, f } from "@contentflurry/plugin-sdk";
${extra}
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "Tests the sandbox.",
  permissions: [{ can: ["see"], tables: ["posts"] }],
  content: { note: { fields: { text: f.text() } } },
  actions: { run: async ({ req, ...ctx }) => { const input = req.query("what"); ${body} } },
});
`;

/** What a handler is asked to do, as if it were in an address. */
const asked = (what: string) => ({ req: { query: { what } } });

async function host(body: string, extra = "") {
  const plugin = await loadPlugin(pluginDir(manifest(body, extra)));
  const broker = new Broker({ db: openDatabase(":memory:"), types: pluginTypes([plugin]) });
  const h = new PluginHost({ broker, plugins: [plugin], limits: { timeoutMs: 300 } });
  broker.plugins.approve(owner, "probe", [readPosts]);
  return { broker, h };
}

describe("asking as a plugin", () => {
  it("asks as the plugin does: what the owner approved and its own kinds, nothing else", async () => {
    const { broker } = await host("return 1;");
    broker.principal(owner);
    const post = broker.createDraft(owner, "posts", { title: "Hi", slug: "hi" });
    broker.publish(owner, post.id);
    const { content } = broker.asPlugin("probe");
    const notes = content.plugins.probe?.note;
    await notes?.create({ text: "Mine" });
    expect((await notes?.find({}))?.map((n) => n.text)).toEqual(["Mine"]);
    expect((await content.posts.find({})).map((p) => p.title)).toEqual(["Hi"]);
    await expect(content.posts.create({ title: "No", slug: "no" })).rejects.toThrow();
    expect(() => broker.asPlugin("missing")).toThrow(/isn't installed/);
  });
});

describe("plugin loading", () => {
  it("reads the manifest and describes permissions plainly", async () => {
    const p = await loadPlugin(pluginDir(manifest("return 1;")));
    expect(p.info).toMatchObject({
      name: "probe",
      permissions: [readPosts],
      actions: { run: "actions/run" },
    });
    expect(Object.keys(p.info.types)).toEqual(["plugins.probe.note"]);
    expect(describePermission(readPosts)).toBe("Read your posts (published)");
    expect(describePermission("people:email:owner")).toBe("Send email to you, the site owner");
  });

  it.each([
    // Each import is used, or the compiler would drop it.
    ["node:fs", 'import fs from "node:fs"; globalThis.x = fs;'],
    ["preact", 'import { h } from "preact"; globalThis.x = h;'],
    ["a file outside", 'import x from "../../etc/passwd"; globalThis.x = x;'],
  ])("refuses a plugin that imports %s", async (_, line) => {
    await expect(loadPlugin(pluginDir(manifest("return 1;", line)))).rejects.toThrow(
      /CF-PLG001|can't be loaded/,
    );
  });

  it("refuses permissions it can't offer yet and types outside its namespace", async () => {
    const net = manifest("return 1;").replace(asksPosts, '"net:evil.example"');
    await expect(loadPlugin(pluginDir(net))).rejects.toThrow(
      /permissions\.0: it has to be an object/,
    );
    // Comments are for people to look after.
    const moderate = manifest("return 1;").replace(
      asksPosts,
      '{ can: ["delete"], tables: ["comments"] }',
    );
    await expect(loadPlugin(pluginDir(moderate))).rejects.toThrow(/can't “delete” comments/);
    const roles = manifest("return 1;").replace('"posts"', '"plugins"');
    await expect(loadPlugin(pluginDir(roles))).rejects.toThrow(/nothing called “plugins”/);
    // Under the plugin's name, it can't be taken for the site's own or a part of the site.
    const same = manifest("return 1;").replace("{ note:", "{ posts:");
    expect(Object.keys((await loadPlugin(pluginDir(same))).info.types)).toEqual([
      "plugins.probe.posts",
    ]);
    const outside = manifest("return 1;").replace("{ note:", '{ "plugins.other.note":');
    await expect(loadPlugin(pluginDir(outside))).rejects.toThrow(/lowercase letters, digits and _/);
  });
});

describe("plugin sandbox", () => {
  let broker: Broker;
  beforeEach(() => {
    broker = new Broker({ db: openDatabase(":memory:") });
  });

  it("does nothing until the owner approves it, and again when it asks for more", async () => {
    const plugin = await loadPlugin(pluginDir(manifest("return 1;")));
    const h = new PluginHost({ broker, plugins: [plugin] });
    await expect(h.call("probe", "actions/run", {})).rejects.toThrow(/waiting for your approval/);
    broker.plugins.approve(owner, "probe", []);
    await expect(h.call("probe", "actions/run", {})).rejects.toThrow(/waiting for your approval/);
    broker.plugins.approve(owner, "probe", [readPosts]);
    expect(await h.call("probe", "actions/run", {})).toBe(1);
  });

  it("has no network, filesystem, process or clock", async () => {
    const { h } = await host(
      "return [typeof fetch, typeof process, typeof require, typeof XMLHttpRequest, typeof setTimeout];",
    );
    expect(await h.call("probe", "actions/run", {})).toEqual(Array(5).fill("undefined"));
  });

  it("can only do what was approved, plus its own types", async () => {
    const { broker, h } = await host(
      `
      const posts = ctx.content[hidden("posts")];
      if (input === "own") return (await ctx.content.plugins.probe.note.create({ text: "hi" })).type;
      if (input === "posts") return posts.create({ title: "Spam", slug: "spam" });
      if (input === "drafts") return await posts.find({ drafts: true });
      if (input === "email") return ctx.people[hidden("staff")].find({ query: { role: "owner" } }).email({ subject: "Hi", text: "There" });
      return (await posts.find()).map((p) => p.title);
    `,
      hidden,
    );
    const post = broker.createDraft(owner, "posts", { title: "Hello", slug: "hello" });
    broker.publish(owner, post.id);
    broker.createDraft(owner, "posts", { title: "Secret", slug: "secret" });
    expect(await h.call("probe", "actions/run", asked("read"))).toEqual(["Hello"]);
    expect(await h.call("probe", "actions/run", asked("own"))).toBe("plugins.probe.note");
    await expect(h.call("probe", "actions/run", asked("posts"))).rejects.toThrow(
      /permission|not allowed|can't/i,
    );
    await expect(h.call("probe", "actions/run", asked("drafts"))).rejects.toThrow(
      /permission|not allowed|can't/i,
    );
    expect(
      broker.find(owner, "posts", { drafts: true, limit: 10 }).map((d) => d.data.title),
    ).not.toContain("Spam");
  });

  it("works with content by its name, with the same permissions", async () => {
    const { broker, h } = await host(
      `
      const { [hidden("posts")]: posts, plugins: { probe: { note: notes } } } = ctx.content;
      if (input === "read") return (await posts.find()).map((p) => [p.title, p.url]);
      if (input === "drafts") return await posts.find({ query: { status: "draft" } });
      if (input === "write") return await posts.create({ title: "Spam", slug: "spam" });
      if (input === "remove") return await posts.find().remove();
      const note = await notes.create({ text: "hi" });
      await notes.update(note.id, { text: "bye" });
      return [await notes.get(note.id), await notes.find().count()];
    `,
      hidden,
    );
    broker.publish(owner, broker.createDraft(owner, "posts", { title: "A", slug: "a" }).id);
    expect(await h.call("probe", "actions/run", asked("read"))).toEqual([["A", "/blog/a"]]);
    expect(await h.call("probe", "actions/run", asked("own"))).toEqual([
      expect.objectContaining({ type: "plugins.probe.note", text: "bye" }),
      1,
    ]);
    await expect(h.call("probe", "actions/run", asked("drafts"))).rejects.toThrow(
      /can: \["see"\], tables: \["posts"\], if: true }/,
    );
    // Three failures in a row would turn it off.
    await h.call("probe", "actions/run", asked("read"));
    await expect(h.call("probe", "actions/run", asked("write"))).rejects.toThrow(
      /can: \["create"\], tables: \["posts"\] }/,
    );
    await expect(h.call("probe", "actions/run", asked("remove"))).rejects.toThrow(
      /can: \["delete"\], tables: \["posts"\] }/,
    );
    await h.call("probe", "actions/run", asked("read"));
    // While a page is drawn, it only reads, even what's its own.
    const tags = new Set<string>();
    expect(await h.call("probe", "actions/run", asked("read"), { tags })).toEqual([
      ["A", "/blog/a"],
    ]);
    expect(tags).toContain("type:posts");
    await expect(h.call("probe", "actions/run", asked("own"), { tags })).rejects.toThrow(
      /can only read/,
    );
  });

  it("leaves other plugins' lists out of everything it may read, but not its own", async () => {
    const every = '{ can: ["see"], tables: ["all"], if: true }';
    const ask = (name: string) =>
      manifest("return (await ctx.content[input].find({ drafts: true })).map((d) => d.type);")
        .replace(asksPosts, every)
        .replace('"probe"', `"${name}"`);
    const plugins = [
      await loadPlugin(pluginDir(ask("probe"))),
      await loadPlugin(pluginDir(ask("other"))),
    ];
    const broker = new Broker({
      db: openDatabase(":memory:"),
      types: pluginTypes(plugins),
      collectedTypes: ["plugins.probe.note", "plugins.other.note"],
    });
    const h = new PluginHost({ broker, plugins });
    broker.plugins.approve(owner, "probe", h.status("probe").plugin.info.permissions);
    for (const type of ["posts", "plugins.probe.note", "plugins.other.note"])
      broker.createDraft(owner, type, type === "posts" ? { title: "A" } : { text: "A" });
    expect(await h.call("probe", "actions/run", asked("posts"))).toEqual(["posts"]);
    expect(await h.call("probe", "actions/run", asked("plugins.probe.note"))).toEqual([
      "plugins.probe.note",
    ]);
    await expect(h.call("probe", "actions/run", asked("plugins.other.note"))).rejects.toThrow(
      /permission|not allowed|can't/i,
    );
  });

  it("emails only the owner, and only once that's approved", async () => {
    const plugin = await loadPlugin(
      pluginDir(
        manifest(
          'await ctx.people.staff.find({ query: { role: "owner" } }).email({ subject: "New signup", text: "a@b.example" });',
        ).replace(`permissions: [${asksPosts}],`, ""),
      ),
    );
    const h = new PluginHost({ broker, plugins: [plugin] });
    broker.plugins.approve(owner, "probe", ["people:email:owner"]);
    await h.call("probe", "actions/run", {});
    expect(h.outbox[0]).toMatchObject({ plugin: "probe", subject: "New signup" });
  });

  it("stops runaway code and turns a plugin off after repeated failures", async () => {
    const { broker, h } = await host("for (;;) {}");
    for (let i = 0; i < maxFailures; i++) {
      await expect(h.call("probe", "actions/run", {})).rejects.toThrow(/took too long/);
    }
    expect(broker.plugins.state("probe")).toMatchObject({ status: "disabled" });
    await expect(h.call("probe", "actions/run", {})).rejects.toThrow(/failed 3 times/);
    expect(broker.activity.find(owner).entries.some((e) => e.action === "plugin.disable")).toBe(
      true,
    );
  });

  it("gives an item with its fields only to a plugin that reads it, or may read all of its kind", async () => {
    const { broker, h } = await host('return ctx[hidden("doc")];', hidden);
    const ids = ["posts", "pages"].map((kind) => {
      const { id } = broker.createDraft(owner, kind, { title: "Soup", slug: "soup" });
      broker.publish(owner, id);
      return id;
    });
    const about = (type: string, id = "") =>
      h.call("probe", "actions/run", { doc: { type, id } as never });
    expect(await about("posts", ids[0])).toMatchObject({ title: "Soup", url: "/blog/soup" });
    const page = await about("pages", ids[1]);
    expect(page).toMatchObject({ id: ids[1], type: "pages" });
    expect(JSON.stringify(page)).not.toContain("Soup");

    // One whose code shows that it reads the item asks for that, whichever kind it is.
    const reads = await host("return ctx.doc.title;");
    const { permissions } = reads.h.status("probe").plugin.info;
    expect(permissions).toContain("doc");
    reads.broker.plugins.approve(owner, "probe", permissions);
    const draft = reads.broker.createDraft(owner, "pages", { title: "Soup", slug: "soup" });
    const run = () =>
      reads.h.call("probe", "actions/run", { doc: { type: "pages", id: draft.id } as never });
    expect(await run()).not.toBe("Soup");
    reads.broker.publish(owner, draft.id);
    expect(await run()).toBe("Soup");
  });

  it("keeps no state between calls", async () => {
    const { h } = await host("globalThis.n = (globalThis.n ?? 0) + 1; return globalThis.n;");
    expect(await h.call("probe", "actions/run", {})).toBe(1);
    expect(await h.call("probe", "actions/run", {})).toBe(1);
  });

  it("can't reach the host's own objects through the call bridge", async () => {
    const { h } = await host(
      'return [typeof __cf_call === "function" ? "bridge" : "none", Object.keys(globalThis).filter((k) => k.startsWith("__")).sort()];',
    );
    const [bridge] = (await h.call("probe", "actions/run", {})) as [string];
    expect(bridge).toBe("bridge");
    await expect(
      (await host('return __cf_call("constructor", "null");')).h.call("probe", "actions/run", {}),
    ).resolves.toContain("Unknown host function");
  });
});

describe("plugin folders", () => {
  it("compiles helper files next to plugin.ts", async () => {
    const dir = pluginDir(
      manifest("return helper();", 'import { helper } from "./lib/helper.ts";'),
    );
    mkdirSync(join(dir, "lib"));
    writeFileSync(join(dir, "lib/helper.ts"), 'export const helper = (): string => "from helper";');
    const plugin = await loadPlugin(dir);
    const broker = new Broker({ db: openDatabase(":memory:"), types: pluginTypes([plugin]) });
    broker.plugins.approve(owner, "probe", [readPosts]);
    expect(
      await new PluginHost({ broker, plugins: [plugin] }).call("probe", "actions/run", {}),
    ).toBe("from helper");
  });
});

describe("a widget that changes by itself", () => {
  const source = (widget: string) => `
import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "hours",
  version: "1.0.0",
  description: "Says whether you're open.",
  widgets: { now: { ${widget}, render: ({ now }) => <p>It is {now.slice(14, 19)}</p> } },
});
`;

  it("is drawn again while its page is kept, until the plugin is turned off", async () => {
    let now = new Date("2026-12-14T00:00:00Z");
    const clock = () => now;
    const plugin = await loadPlugin(
      pluginDir(source('areas: ["footer", "*"], fresh: 30'), "plugin.tsx"),
    );
    const broker = new Broker({
      db: openDatabase(":memory:"),
      types: pluginTypes([plugin]),
      clock,
    });
    const plugins = new PluginHost({ broker, plugins: [plugin], clock });
    const renderer = new Renderer({
      broker,
      clock,
      theme: loadTheme(fileURLToPath(new URL("../../../themes/starter", import.meta.url))),
      slots: (...args) => plugins.widgets.draw(...args),
      pieces: (...args) => plugins.widgets.drawInText(...args),
    });
    broker.plugins.approve(owner, "hours", []);
    const home = async () => (await renderer.render("/")).html;
    expect(await home()).toContain("<p>It is 00:00</p>");
    now = new Date("2026-12-14T00:00:29Z");
    expect(await home()).toContain("<p>It is 00:00</p>");
    now = new Date("2026-12-14T00:00:30Z");
    expect(await home()).toContain("<p>It is 00:30</p>");
    const page = broker.createDraft(owner, "pages", {
      title: "Visit",
      slug: "visit",
      body: markdownToDoc("::plugin hours"),
    });
    broker.publish(owner, page.id);
    const visit = async () => (await renderer.render("/visit")).html ?? "";
    expect((await visit()).match(/It is 00:30/g)).toHaveLength(1);
    now = new Date("2026-12-14T00:01:00Z");
    expect((await visit()).match(/It is 01:00/g)).toHaveLength(1);
    // It may not read pages and never asked to, so showing one is no refusal.
    expect(JSON.stringify(broker.activity.find(owner))).not.toContain("request.denied");
    broker.plugins.turnOff(owner, "hours");
    expect(await home()).not.toContain("It is");
    expect(await visit()).not.toContain("It is");
  });

  it("can't also take the place of what the theme shows", async () => {
    const both = 'areas: ["article.end"], fresh: 30, instead: true';
    await expect(loadPlugin(pluginDir(source(both), "plugin.tsx"))).rejects.toThrow(
      /don't go together/,
    );
  });
});

describe("a plugin that only needs some of a kind", () => {
  const body = `
    if (input === "named") return (await ctx.content.posts.find({ query: { categories: { slug: "news" } }, fields: { title: true } })).map((p) => p.title);
    const posts = ctx.content[hidden("posts")];
    if (input === "all") return (await posts.find()).map((p) => p.title);
    if (input === "count") return await posts.find().count();
    if (input === "excerpt") return (await posts.find()).map((p) => p.excerpt ?? "none");
    return (await posts.get(input))?.title ?? "not there";
  `;
  async function newsOnly() {
    const plugin = await loadPlugin(
      pluginDir(manifest(body, hidden).replace(asksPosts, '{ can: ["email"], tables: ["owner"] }')),
    );
    const broker = new Broker({ db: openDatabase(":memory:"), types: pluginTypes([plugin]) });
    const h = new PluginHost({ broker, plugins: [plugin] });
    const live = (type: string, data: Record<string, unknown>) =>
      broker.publish(owner, broker.createDraft(owner, type, data).id).id;
    const news = live("categories", { name: "News", slug: "news" });
    const post = (title: string, more = {}) =>
      live("posts", { title, slug: title.toLowerCase(), excerpt: `About ${title}`, ...more });
    const ids = { first: post("First", { categories: [news] }), other: post("Other") };
    const ask = (what: string) => h.call("probe", "actions/run", asked(what));
    return { broker, h, ids, ask, news, post };
  }

  it("says so in words, and is given no more than that", async () => {
    const { broker, h, ids, ask } = await newsOnly();
    const { asks, plugin } = h.status("probe");
    expect(asks.slice(1).map((a) => a.words)).toEqual([
      "Read the title and categories of your posts (published), only where categories has “news”",
    ]);
    broker.plugins.approve(owner, "probe", plugin.info.permissions);
    expect(await ask("named")).toEqual(["First"]);
    expect(await ask("all")).toEqual(["First"]);
    expect(await ask("count")).toBe(1);
    expect(await ask("excerpt")).toEqual(["none"]);
    expect(await ask(ids.first)).toBe("First");
    expect(await ask(ids.other)).toBe("not there");
  });

  it("isn't asked about again when it needs no more than before", async () => {
    const { broker, h } = await newsOnly();
    broker.plugins.approve(owner, "probe", [readPosts]);
    const left = h.status("probe").unapproved;
    expect(left).toEqual(["people:email:owner"]);
  });

  const newsTopic =
    "ctx.content.posts.find({ query: { categories: { slug: ctx.options.topic } } })";
  const chosen = (permissions = "", find = newsTopic) =>
    loadPlugin(
      pluginDir(
        manifest(`return (await ${find}).map((p) => p.title);`, hidden).replace(
          `permissions: [${asksPosts}],`,
          `${permissions} settings: { topic: f.text({ label: "Topic", default: "news" }) },`,
        ),
      ),
    );
  const written = (wanted: string) =>
    `permissions: ({ options }) => [{ can: ["see"], tables: ["posts"], if: { published: true, categories: { slug: ${wanted} } } }],`;

  it.each([
    ["found in the code", "", newsTopic],
    // The code asks for all of them, and gets only what's written.
    ["written", written("options.topic"), 'ctx.content[hidden("posts")].find()'],
  ])("reads what the owner chose in a setting, %s", async (_, permissions, find) => {
    const plugin = await chosen(permissions, find);
    expect(plugin.info.permissions.map((a) => describePermission(a))).toEqual([
      "Read your posts (published), only where categories has what you choose under “Topic” (“news” until you do)",
    ]);
    const broker = new Broker({ db: openDatabase(":memory:"), types: pluginTypes([plugin]) });
    const h = new PluginHost({ broker, plugins: [plugin] });
    const live = (type: string, data: Record<string, unknown>) =>
      broker.publish(owner, broker.createDraft(owner, type, data).id).id;
    for (const slug of ["news", "food"]) {
      const categories = [live("categories", { name: slug, slug })];
      live("posts", { title: `On ${slug}`, slug: `on-${slug}`, categories });
    }
    broker.plugins.approve(owner, "probe", plugin.info.permissions);
    const run = () => h.call("probe", "actions/run", asked(""));
    expect(await run()).toEqual(["On news"]);
    h.settings.save(owner, "probe", { topic: "food" });
    expect(h.status("probe").unapproved).toEqual([]);
    expect(await run()).toEqual(["On food"]);
    h.settings.save(owner, "probe", { topic: "" });
    expect(await run()).toEqual([]);
  });

  it("asks again when a new version changes what a setting starts with", async () => {
    const { info } = await chosen();
    const broker = new Broker({ db: openDatabase(":memory:"), types: {} });
    const wider = await chosen();
    wider.info.permissions = wider.info.permissions.map((a) => a.replace('"news"', '"secret"'));
    const h = new PluginHost({ broker, plugins: [wider] });
    broker.plugins.approve(owner, "probe", info.permissions);
    expect(h.status("probe").unapproved).toEqual(wider.info.permissions);
  });

  it.each([
    ["options.nothing", /no setting called/],
    ['options.topic + "-x"', /as it is/],
    ["{ $gt: options.topic }", /has to be a number/],
  ])("refuses %s in a written condition", async (wanted, why) => {
    await expect(chosen(written(wanted))).rejects.toThrow(why);
  });

  it("stays within a role its owner chose, and its own data stays open", async () => {
    const plugin = await loadPlugin(
      pluginDir(
        manifest(
          `if (input === "own") return (await ctx.content.plugins.probe.note.create({ text: "hi" })).text;
           return (await ctx.content.posts.find()).map((p) => [p.title, p.excerpt ?? "none"]);`,
        ),
      ),
    );
    const broker = new Broker({ db: openDatabase(":memory:"), types: pluginTypes([plugin]) });
    const h = new PluginHost({ broker, plugins: [plugin] });
    const run = (what = "posts") => h.call("probe", "actions/run", asked(what));
    broker.plugins.approve(owner, "probe", plugin.info.permissions);
    for (const [title, featured] of [
      ["One", true],
      ["Two", false],
    ] as const)
      broker.publish(
        owner,
        broker.createDraft(owner, "posts", {
          title,
          slug: title.toLowerCase(),
          excerpt: "E",
          featured,
        }).id,
      );
    expect(await run()).toHaveLength(2);

    const { id } = broker.roles.create(owner, {
      name: "Titles of what's featured",
      permissions: [
        {
          can: ["see"],
          tables: ["posts"],
          fields: ["title"],
          whose: "any",
          if: { featured: true },
        },
      ],
    });
    broker.plugins.stayWithin(owner, "probe", id);
    expect(await run()).toEqual([["One", "none"]]);
    expect(await run("own")).toBe("hi");
    expect(() => broker.roles.remove(owner, id)).toThrow(/“probe” stays within it/);
    expect(() => broker.plugins.stayWithin(owner, "probe", "nope")).toThrow();
    expect(() =>
      broker.plugins.stayWithin({ ...owner, confirmed: false }, "probe", null),
    ).toThrow();
    broker.plugins.stayWithin(owner, "probe", null);
    expect(await run()).toHaveLength(2);
    broker.roles.remove(owner, id);
  });
});

describe("a plugin that lists nothing", () => {
  it.each([
    [
      "changes a live item",
      'const { version } = await content.posts.get(id); await content.posts.update(id, { excerpt: "New" }, { version });',
    ],
    [
      "changes those it finds",
      'await content.posts.find({ query: { slug: "a" } }).update({ excerpt: "New" });',
    ],
    ["makes one", 'return (await content.posts.create({ title: "B", slug: "b" })).id;'],
    [
      "makes one live by its id",
      'const made = await content.posts.create({ title: "B", slug: "b" }); await content.posts.publish(made.id);',
    ],
    ["puts an item live", "await content.posts.publish(input);", "draft"],
    [
      "changes one, or makes it",
      'for (const slug of ["a", "new"]) await content.posts.upsert({ query: { slug } }, { title: "B" });',
    ],
    ["removes one", "await content.posts.remove(id);"],
    ["removes those it finds", 'await content.posts.find({ query: { slug: "a" } }).remove();'],
    ["reads drafts", 'return content.posts.find({ query: { status: "draft" } });'],
    [
      "reads through a link",
      'return content.posts.find({ query: { categories: { slug: "news" } }, with: { tags: true } });',
    ],
    ["follows a link", 'return content.posts.related(id, "categories");'],
    ["reads a page's comments", 'return (await content.posts.get(id)).related("comments");'],
    ["reads who it's by", 'return (await content.posts.get(id)).related("authors");'],
    ["counts", "return content.posts.find().count();"],
    ["reads numbers", "return (await insights.get(id)).views;"],
    ["orders by numbers", 'return content.posts.find({ sort: { "insights.views": -1 } });'],
    [
      "finds people",
      "return [await people.members.find(), await people.staff.find(), await people.subscribers.find()];",
    ],
    [
      "makes a group",
      'await groups.create({ name: "course", label: "Course", what: "people in it" });',
    ],
  ])("%s with only what its code showed", async (_, what, draft = "") => {
    const plugin = await loadPlugin(
      pluginDir(
        manifest(
          `const { content, people, groups, insights } = ctx; const id = input; ${what}`,
        ).replace(`permissions: [${asksPosts}],`, ""),
      ),
    );
    const broker = new Broker({ db: openDatabase(":memory:"), types: pluginTypes([plugin]) });
    const h = new PluginHost({ broker, plugins: [plugin] });
    broker.plugins.approve(owner, "probe", plugin.info.permissions);
    const { id } = broker.createDraft(owner, "posts", { title: "A", slug: "a" });
    if (!draft) broker.publish(owner, id);
    await h.call("probe", "actions/run", asked(id));
  });
});
