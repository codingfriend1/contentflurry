import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPlugin, testPlugin } from "../src/index.ts";

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-plugin-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const plugin = (form: string, more = "", head = "") => `${head}
import { definePlugin, el, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "For tests.",${more}
  types: { probe_note: type.collection({ fields: { text: f.text() } }) },
  fragments: { footer: "form" },
  routes: { send: "send" },
  handlers: {
    form: (input: any, ctx: any) => {
      ${form}
    },
    send: (input: any, ctx: any) => {
      ctx.create("probe_note", { text: input.form.text });
      ctx.emailOwner("New note", input.form.text);
      return { message: ctx.now };
    },
  },
});
`;

describe("testPlugin", () => {
  it("runs a plugin on a site in memory, with what it stores and sends", async () => {
    const site = await testPlugin(
      folder({
        "plugin.ts": plugin(
          'return el("p", null, input.path, ...ctx.query("posts").map((d) => String(d.data.title)));',
          '\n  permissions: ["content:read:posts", "email:send"],',
        ),
      }),
      { now: "2030-01-02T03:04:05.000Z" },
    );
    site.add("posts", { title: "First <post>" });
    expect(await site.slot("footer", "/about")).toContain("/aboutFirst &lt;post&gt;");
    expect(await site.post("send", { text: "Hi" })).toEqual({
      message: "2030-01-02T03:04:05.000Z",
    });
    expect(site.stored("probe_note")).toEqual([{ text: "Hi" }]);
    expect(site.emails()).toEqual([{ subject: "New note", text: "Hi" }]);
    await expect(site.post("sned")).rejects.toThrow('no route called "sned". It has: send.');
    await expect(site.slot("header")).rejects.toThrow("It has: footer.");
  });

  it("answers with an image for ctx.saveImage, and shows the headers sent", async () => {
    const site = await testPlugin(
      folder({
        "plugin.ts": `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "pics", version: "1.0.0", description: "For tests.",
  permissions: ["media:write"],
  services: { pictures: { host: "img.example.com", why: "keep pictures" } },
  types: { pics_kept: type.collection({ fields: { picture: f.media() } }) },
  routes: { keep: "keep" },
  handlers: {
    keep: async (_: any, ctx: any) => {
      const r = await ctx.saveImage("pictures", "/a.jpg", { headers: { "If-None-Match": "x" } });
      ctx.create("pics_kept", { picture: r.image.id });
      return { message: r.headers.etag };
    },
  },
});`,
      }),
      {
        answer: () => ({
          headers: { etag: "e1" },
          body: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
        }),
      },
    );
    expect(await site.post("keep")).toEqual({ message: "e1" });
    expect(site.requests()).toMatchObject([{ path: "/a.jpg", headers: { "if-none-match": "x" } }]);
    expect(site.stored("pics_kept")).toEqual([{ picture: expect.any(String) }]);
  });

  it("keeps running a plugin that keeps failing, and says where it fails", async () => {
    const site = await testPlugin(folder({ "plugin.ts": plugin("return nope.x;") }));
    for (let i = 0; i < 5; i++)
      await expect(site.slot("footer")).rejects.toThrow(
        "'nope' is not defined (plugin.ts, line 12: return nope.x;)",
      );
  });
});

describe("a type shown without pages", () => {
  it("is asked for, and the plugin keeps its items up to date", async () => {
    const dir = folder({
      "plugin.ts": `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "For tests.",
  types: { probe_video: type.collection({ title: "title", shown: true, fields: { title: f.text() } }) },
  routes: { add: "add", rename: "rename", drop: "drop" },
  handlers: {
    add: (input: any, ctx: any) => ({ message: ctx.publish(ctx.create("probe_video", { title: "Old" }).id).id }),
    rename: (input: any, ctx: any) => { ctx.publish(ctx.update(input.form.id, { title: "New" }).id); return { message: "ok" }; },
    drop: (input: any, ctx: any) => { ctx.trash(input.form.id); return { message: "ok" }; },
  },
});`,
    });
    expect((await loadPlugin(dir)).info.permissions).toContain("shown:probe_video");
    const site = await testPlugin(dir);
    const { message: id } = (await site.post("add")) as { message: string };
    await site.post("rename", { id });
    expect(site.stored("probe_video")).toEqual([{ title: "New" }]);
    await site.post("drop", { id });
    expect(site.stored("probe_video")).toEqual([]);
  });
});

describe("errors for the plugin's author", () => {
  it.each([
    ["a typing mistake", plugin('return el("p", null, "x";'), /\(plugin\.ts, line 12: return el/],
    [
      "a crash while loading",
      plugin("return 1;", "", "const z = (undefined as any).q;"),
      /line 1: /,
    ],
    ["no default export", "export const a = 1;", /export default definePlugin/],
    [
      "a wrong name to import",
      plugin("return qq();", "", 'import { qq } from "@contentflurry/plugin-sdk";'),
      /has nothing called "qq"/,
    ],
    [
      "a missing handler",
      plugin("return 1;").replace('"form" }', '"frm" }'),
      /Its handlers are "form", "send"/,
    ],
    [
      "a misspelled permission",
      plugin("return 1;", '\n permissions: ["content:raed:posts"],'),
      /Use one like/,
    ],
  ])("explains %s", async (_, source, message) => {
    await expect(loadPlugin(folder({ "plugin.ts": source }))).rejects.toThrow(message);
  });

  it("points into the right file, and names a missing permission", async () => {
    const lib = await testPlugin(
      folder({
        "plugin.ts": plugin("return x();", "", 'import { x } from "./lib.ts";'),
        "lib.ts": 'export const x = (): string => {\n\n  throw new Error("boom");\n};',
      }),
    );
    await expect(lib.slot("footer")).rejects.toThrow(
      'boom (lib.ts, line 3: throw new Error("boom");)',
    );
    const query = await testPlugin(folder({ "plugin.ts": plugin('return ctx.query("posts");') }));
    await expect(query.slot("footer")).rejects.toThrow(
      /needs "content:read:posts" in its permissions/,
    );
  });
});

describe("settings", () => {
  const withSettings = (settings: string) =>
    folder({
      "plugin.ts": `
import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "For tests.",
  settings: { ${settings} },
  handlers: { read: (_, ctx) => ctx.settings },
});
`,
    });
  const all = `
    title: f.text({ label: "Title", default: "Hi", maxLength: 5, required: true }),
    many: f.number({ label: "How many", default: 3, min: 1, max: 9 }),
    on: f.boolean({ label: "On", default: true }),
    side: f.choice({ left: "Left", right: "Right" }, { label: "Side", default: "left" }),
    days: f.choice({ mon: "Monday", tue: "Tuesday" }, { label: "Days", many: true }),`;

  it("reach handlers as the owner's choices over the defaults", async () => {
    const dir = withSettings(all);
    expect(await (await testPlugin(dir)).call("read")).toEqual({
      title: "Hi",
      many: 3,
      on: true,
      side: "left",
      days: [],
    });
    const chosen = { title: "Yo", many: 9, on: false, side: "right", days: ["tue"] };
    expect(await (await testPlugin(dir, { settings: chosen })).call("read")).toEqual(chosen);
    await expect(testPlugin(dir, { settings: { title: "Too long", many: 12 } })).rejects.toThrow(
      "“Title” can have up to 5 characters. It has 8. “How many” has to be between 1 and 9.",
    );
    await expect(testPlugin(dir, { settings: { titel: "x" } })).rejects.toThrow(
      'no setting called "titel"',
    );
  });

  it.each([
    ['a: f.text({ label: "" })', /settings\.a\.label/],
    [
      'a: f.number({ label: "A", default: 5, max: 3 })',
      /settings\.a\.default: has to be 3 or less/,
    ],
    [
      'a: f.choice({ x: "X", y: "Y" }, { label: "A", default: "z" as any })',
      /has to be one of its choices: x, y/,
    ],
    ['"a-b": f.boolean({ label: "A", default: true })', /settings\.a-b/],
  ])("are refused when they can't work: %s", async (settings, message) => {
    await expect(loadPlugin(withSettings(settings))).rejects.toThrow(message);
  });
});

describe("reader stats", () => {
  const stats = (permissions: string) =>
    folder({
      "plugin.ts": `import { chart, definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "counts",
  version: "1.0.0",
  description: "For tests.",
  permissions: ${permissions},
  admin: { stats: { title: "Stats", run: "page" } },
  fragments: { footer: "piece" },
  handlers: {
    page: ({ query }: any, ctx: any) => {
      const days = ctx.stats({ from: query.from ?? "2026-03-01", to: "2026-03-02", by: "day" });
      return chart.line({ label: "Views", x: days.map((d: any) => d.key), series: [{ name: "Views", values: days.map((d: any) => d.views) }] });
    },
    piece: (_: any, ctx: any) => String(ctx.stats({ from: "2026-03-01", to: "2026-03-02" })[0].views),
  },
});`,
    });

  it("lets an admin page chart them, once the owner allows it, but never a piece of a page", async () => {
    const t = await testPlugin(stats('["readers:read"]'), { now: "2026-03-02T12:00:00Z" });
    t.views({ day: "2026-03-01" }, { day: "2026-03-01" }, {});
    const html = await t.adminPage("stats");
    expect(html).toContain('aria-label="Views: Views 3 in all, 2026-03-01 to 2026-03-02"');
    expect(await t.adminPage("stats", { from: "2026-03-02" })).toContain("Views 1 in all");
    await expect(t.slot("footer")).rejects.toThrow(/a piece of a page can't use it/);

    const without = await testPlugin(stats('["readers:read"]'), { approved: [] });
    await expect(without.adminPage("stats")).rejects.toThrow(/waiting for your approval/);
  });

  it("refuses without readers:read", async () => {
    const t = await testPlugin(stats("[]"), { now: "2026-03-02T12:00:00Z" });
    await expect(t.adminPage("stats")).rejects.toThrow(/see how often pages are read/);
  });
});

it("tells a plugin which day it is where the site is", async () => {
  const dir = folder({
    "plugin.ts": `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "today",
  version: "1.0.0",
  description: "For tests.",
  permissions: [],
  fragments: { footer: "piece" },
  handlers: { piece: (_: any, ctx: any) => ctx.today },
});`,
  });
  const t = await testPlugin(dir, { now: "2026-03-02T01:00:00Z" });
  t.add("site", { title: "Away", timezone: "America/Chicago" });
  expect(await t.slot("footer")).toContain("2026-03-01");
});
