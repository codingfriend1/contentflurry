import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Broker, markdownToDoc, openDatabase, type Principal } from "@contentflurry/core";
import { loadTheme, Renderer } from "@contentflurry/render";
import { beforeEach, describe, expect, it } from "vitest";
import {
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

const manifest = (body: string, extra = "") => `
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
${extra}
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "Tests the sandbox.",
  permissions: ["content:read:posts"],
  types: { probe_note: type.collection({ fields: { text: f.text() } }) },
  actions: { run: async ({ req, ...ctx }) => { const input = req.query("what"); ${body} } },
});
`;

/** What a handler is asked to do, as if it were in an address. */
const asked = (what: string) => ({ req: { query: { what } } });

async function host(body: string, extra = "") {
  const plugin = await loadPlugin(pluginDir(manifest(body, extra)));
  const broker = new Broker({ db: openDatabase(":memory:"), types: pluginTypes([plugin]) });
  const h = new PluginHost({ broker, plugins: [plugin], limits: { timeoutMs: 300 } });
  broker.plugins.approve(owner, "probe", ["content:read:posts"]);
  return { broker, h };
}

describe("plugin loading", () => {
  it("reads the manifest and describes permissions plainly", async () => {
    const p = await loadPlugin(pluginDir(manifest("return 1;")));
    expect(p.info).toMatchObject({
      name: "probe",
      permissions: ["content:read:posts"],
      actions: { run: "actions/run" },
    });
    expect(Object.keys(p.info.types)).toEqual(["probe_note"]);
    expect(describePermission("content:read:posts")).toBe("Read your posts (published)");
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
    const net = manifest("return 1;").replace('"content:read:posts"', '"net:evil.example"');
    await expect(loadPlugin(pluginDir(net))).rejects.toThrow(/net:evil.example/);
    // A kind of content by this name would open every table there is.
    const all = manifest("return 1;").replace("content:read:posts", "content:publish:all");
    await expect(loadPlugin(pluginDir(all))).rejects.toThrow(/publish:all/);
    // Comments are for people to look after.
    const moderate = manifest("return 1;").replace("content:read:posts", "content:delete:comments");
    await expect(loadPlugin(pluginDir(moderate))).rejects.toThrow(/delete:comments/);
    const read = manifest("return 1;").replace("content:read:posts", "content:read:comments");
    expect((await loadPlugin(pluginDir(read))).info.permissions).toEqual(["content:read:comments"]);
    const named = manifest("return 1;")
      .replace('"probe"', '"images"')
      .replace("probe_note", "images");
    await expect(loadPlugin(pluginDir(named))).rejects.toThrow(/already the name of a part/);
    const type = manifest("return 1;").replace("probe_note", "posts");
    await expect(loadPlugin(pluginDir(type))).rejects.toThrow(/must start with "probe_"/);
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
    broker.plugins.approve(owner, "probe", ["content:read:posts"]);
    expect(await h.call("probe", "actions/run", {})).toBe(1);
  });

  it("has no network, filesystem, process or clock", async () => {
    const { h } = await host(
      "return [typeof fetch, typeof process, typeof require, typeof XMLHttpRequest, typeof setTimeout];",
    );
    expect(await h.call("probe", "actions/run", {})).toEqual(Array(5).fill("undefined"));
  });

  it("can only do what was approved, plus its own types", async () => {
    const { broker, h } = await host(`
      if (input === "own") return (await ctx.content.probe_note.create({ text: "hi" })).type;
      if (input === "posts") return ctx.content.posts.create({ title: "Spam", slug: "spam" });
      if (input === "drafts") return await ctx.content.posts.find({ drafts: true });
      if (input === "email") return ctx.people.staff.find({ query: { role: "owner" } }).email({ subject: "Hi", text: "There" });
      return (await ctx.content.posts.find()).map((p) => p.title);
    `);
    const post = broker.createDraft(owner, "posts", { title: "Hello", slug: "hello" });
    broker.publish(owner, post.id);
    broker.createDraft(owner, "posts", { title: "Secret", slug: "secret" });
    expect(await h.call("probe", "actions/run", asked("read"))).toEqual(["Hello"]);
    expect(await h.call("probe", "actions/run", asked("own"))).toBe("probe_note");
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
    const { broker, h } = await host(`
      const { posts, probe_note: notes } = ctx.content;
      if (input === "read") return (await posts.find()).map((p) => [p.title, p.url]);
      if (input === "drafts") return await posts.find({ query: { status: "draft" } });
      if (input === "write") return await posts.create({ title: "Spam", slug: "spam" });
      if (input === "remove") return await posts.find().remove();
      const note = await notes.create({ text: "hi" });
      await notes.update(note.id, { text: "bye" });
      return [await notes.get(note.id), await notes.find().count()];
    `);
    broker.publish(owner, broker.createDraft(owner, "posts", { title: "A", slug: "a" }).id);
    expect(await h.call("probe", "actions/run", asked("read"))).toEqual([["A", "/blog/a"]]);
    expect(await h.call("probe", "actions/run", asked("own"))).toEqual([
      expect.objectContaining({ type: "probe_note", text: "bye" }),
      1,
    ]);
    await expect(h.call("probe", "actions/run", asked("drafts"))).rejects.toThrow(
      /content:readDrafts:posts/,
    );
    // Three failures in a row would turn it off.
    await h.call("probe", "actions/run", asked("read"));
    await expect(h.call("probe", "actions/run", asked("write"))).rejects.toThrow(
      /content:write:posts/,
    );
    await expect(h.call("probe", "actions/run", asked("remove"))).rejects.toThrow(
      /content:delete:posts/,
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
    const all = "content:readDrafts:*";
    const ask = (name: string, own: string) =>
      manifest("return (await ctx.content[input].find({ drafts: true })).map((d) => d.type);")
        .replace('"content:read:posts"', `"${all}"`)
        .replace('"probe"', `"${name}"`)
        .replaceAll("probe_note", own);
    const plugins = [
      await loadPlugin(pluginDir(ask("probe", "probe_note"))),
      await loadPlugin(pluginDir(ask("other", "other_note"))),
    ];
    const broker = new Broker({
      db: openDatabase(":memory:"),
      types: pluginTypes(plugins),
      collectedTypes: ["probe_note", "other_note"],
    });
    const h = new PluginHost({ broker, plugins });
    broker.plugins.approve(owner, "probe", [all]);
    for (const type of ["posts", "probe_note", "other_note"])
      broker.createDraft(owner, type, type === "posts" ? { title: "A" } : { text: "A" });
    expect(await h.call("probe", "actions/run", asked("posts"))).toEqual(["posts"]);
    expect(await h.call("probe", "actions/run", asked("probe_note"))).toEqual(["probe_note"]);
    await expect(h.call("probe", "actions/run", asked("other_note"))).rejects.toThrow(
      /permission|not allowed|can't/i,
    );
  });

  it("emails only the owner, and only with people:email:owner", async () => {
    const plugin = await loadPlugin(
      pluginDir(
        manifest(
          'await ctx.people.staff.find({ query: { role: "owner" } }).email({ subject: "New signup", text: "a@b.example" });',
        ).replace('["content:read:posts"]', '["people:email:owner"]'),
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

  it("gives an item with its fields only to a plugin that may read it", async () => {
    const { broker, h } = await host("return ctx.doc;");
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
    broker.plugins.approve(owner, "probe", ["content:read:posts"]);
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
