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
import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "For tests.",${more}
  content: { probe_note: { fields: { text: f.text() } } },
  widgets: {
    form: { areas: ["footer"], render: async (ctx: any) => {
      ${form}
    } },
  },
  actions: {
    send: async ({ req, content, people, now }: any) => {
      const { text } = req.form();
      await content.probe_note.create({ text });
      await people.staff.find({ query: { role: "owner" } }).email({ subject: "New note", text });
      return { message: now };
    },
  },
});
`;

describe("what a plugin brings", () => {
  const of = (content: string, imports = "definePlugin, f") =>
    folder({
      "plugin.ts": `import { ${imports} } from "@contentflurry/plugin-sdk";
export default definePlugin({ name: "shelf", version: "1.0.0", description: "For tests.", ${content} });`,
    });
  const slug = 'title: f.text(), slug: f.slug({ from: "title", unique: true, required: true })';

  it("is described as in the settings file", async () => {
    const { info } = await loadPlugin(
      of(`content: {
        shelf: { label: "Books", one: "Book", url: "/books/:slug", titleField: "title", fields: { ${slug} } },
        shelf_quote: { public: true, fields: { text: f.text() } },
      }`),
    );
    expect(info.types.shelf).toMatchObject({
      kind: "collection",
      label: "Books",
      one: "Book",
      route: "/books/:slug",
      title: "title",
    });
    expect(info.types.shelf_quote).toMatchObject({ shown: true });
  });

  it("says what to write instead of the old way, and what a page needs", async () => {
    const old = "types: { shelf: type.collection({ fields: {} }) }";
    for (const dir of [of(old, "definePlugin, f, type"), of("types: { shelf: { fields: {} } }")])
      await expect(loadPlugin(dir)).rejects.toThrow(/called `content` now/);
    await expect(
      loadPlugin(of('content: { shelf: { url: "/books/:slug", fields: { title: f.text() } } }')),
    ).rejects.toThrow(/has a `url`, so it needs slug/);
    await expect(loadPlugin(of("content: { recipe: { fields: {} } }"))).rejects.toThrow(
      /can't be in `content`.*"shelf_recipe"/,
    );
  });

  it("can be tested beside other content", async () => {
    const site = await testPlugin(of(""), {
      content: { recipes: { url: "/recipes/:slug", titleField: "title", fields: {} } },
    });
    expect(site).toBeTruthy();
  });
});

describe("testPlugin", () => {
  it("runs a plugin on a site in memory, with what it stores and sends", async () => {
    const site = await testPlugin(
      folder({
        "plugin.ts": plugin(
          "return [ctx.path, ...(await ctx.content.posts.find()).map((d: any) => d.title)];",
          '\n  permissions: [{ can: ["see"], tables: ["posts"] }, { can: ["email"], tables: ["owner"] }],',
        ),
      }),
      { now: "2030-01-02T03:04:05.000Z" },
    );
    site.add("posts", { title: "First <post>" });
    expect(await site.widget("form", { page: "/about" })).toContain("/aboutFirst &lt;post&gt;");
    expect(await site.action("send", { text: "Hi" })).toEqual({
      message: "2030-01-02T03:04:05.000Z",
    });
    expect(site.stored("probe_note")).toEqual([{ text: "Hi" }]);
    expect(site.emails()).toEqual([{ subject: "New note", text: "Hi" }]);
    await expect(site.action("sned")).rejects.toThrow('no action called "sned". It has: send.');
    await expect(site.widget("from")).rejects.toThrow("It has: form.");
  });

  it("answers with an image for media.create, and shows the headers sent", async () => {
    const site = await testPlugin(
      folder({
        "plugin.ts": `import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "pics", version: "1.0.0", description: "For tests.",
  permissions: [{ can: ["create"], tables: ["images"] }],
  services: { pictures: { host: "img.example.com", why: "keep pictures" } },
  content: { pics_kept: { fields: { picture: f.media() } } },
  actions: {
    keep: async ({ media, content }: any) => {
      const r = await media.create({ from: "pictures", path: "/a.jpg", headers: { "If-None-Match": "x" } });
      await content.pics_kept.create({ picture: r.image.id });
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
    expect(await site.action("keep")).toEqual({ message: "e1" });
    expect(site.requests()).toMatchObject([{ path: "/a.jpg", headers: { "if-none-match": "x" } }]);
    expect(site.stored("pics_kept")).toEqual([{ picture: expect.any(String) }]);
  });

  it("keeps running a plugin that keeps failing, and says where it fails", async () => {
    const site = await testPlugin(folder({ "plugin.ts": plugin("return nope.x;") }));
    for (let i = 0; i < 5; i++)
      await expect(site.widget("form")).rejects.toThrow(
        "'nope' is not defined (plugin.ts, line 10: return nope.x;)",
      );
  });
});

describe("a type shown without pages", () => {
  it("is asked for, and the plugin keeps its items up to date", async () => {
    const dir = folder({
      "plugin.ts": `import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "For tests.",
  content: { probe_video: { titleField: "title", public: true, fields: { title: f.text() } } },
  actions: {
    add: async ({ content: { probe_video } }: any) => {
      const { id } = await probe_video.create({ title: "Old" });
      await probe_video.publish(id);
      return { message: id };
    },
    rename: async ({ req, content: { probe_video } }: any) => {
      const { id } = await probe_video.update(req.form().id, { title: "New" });
      await probe_video.publish(id);
    },
    drop: async ({ req, content }: any) => { await content.probe_video.remove(req.form().id); },
  },
});`,
    });
    expect((await loadPlugin(dir)).info.permissions).toContain("shown:probe_video");
    const site = await testPlugin(dir);
    const { message: id } = (await site.action("add")) as { message: string };
    await site.action("rename", { id });
    expect(site.stored("probe_video")).toEqual([{ title: "New" }]);
    await site.action("drop", { id });
    expect(site.stored("probe_video")).toEqual([]);
  });
});

describe("errors for the plugin's author", () => {
  it.each([
    ["a typing mistake", plugin('return ["x";'), /\(plugin\.ts, line 10: return \["x/],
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
      "a handler that is only a name",
      plugin("return 1;").replace(/render: .*/, 'render: "form", x: () => {'),
      /widgets\.form\.render: has to be a function/,
    ],
    [
      "a misspelled permission",
      plugin("return 1;", '\n permissions: [{ can: ["reed"], tables: ["posts"] }],'),
      /permissions\.0\.can\.0/,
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
    await expect(lib.widget("form")).rejects.toThrow(
      'boom (lib.ts, line 3: throw new Error("boom");)',
    );
    const query = await testPlugin(
      folder({
        "plugin.ts": plugin(
          'return (await ctx.content["po" + "sts"].find()).length;',
          '\n permissions: [{ can: ["email"], tables: ["owner"] }],',
        ),
      }),
    );
    await expect(query.widget("form")).rejects.toThrow(
      /add { can: \["see"\], tables: \["posts"\] } to its `permissions`/,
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
  actions: { read: ({ options }) => options },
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
    expect(await (await testPlugin(dir)).call("actions/read")).toEqual({
      title: "Hi",
      many: 3,
      on: true,
      side: "left",
      days: [],
    });
    const chosen = { title: "Yo", many: 9, on: false, side: "right", days: ["tue"] };
    expect(await (await testPlugin(dir, { settings: chosen })).call("actions/read")).toEqual(
      chosen,
    );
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

describe("insights", () => {
  /** Insights are found by a name the code makes as it runs, so only what `sees` says is asked for. */
  const counts = (...sees: string[]) =>
    folder({
      "plugin.tsx": `import { Chart, definePlugin } from "@contentflurry/plugin-sdk";
const part = (name: string) => name;
const days = { from: "2026-03-01", to: "2026-03-02" };
export default definePlugin({
  name: "counts",
  version: "1.0.0",
  description: "For tests.",
  permissions: [{ can: ["email"], tables: ["owner"] }, ${sees.map((name) => `{ can: ["see"], tables: ["${name}"] },`).join("")}],
  insights: { shares: {} },
  votes: { hearts: {} },
  polls: { why: { choices: ["clear", "more"], likes: ["more"] }, stars: { label: "Stars", choices: ["1", "2"] } },
  admin: { stats: { title: "Stats", render: async ({ req, [part("insights")]: insights }: any) => {
    const found = await insights.find({ ...days, from: req.query("from") ?? days.from, by: "day" });
    return <Chart.Line label="Views" x={found.map((d) => d.day)} series={[{ name: "Views", values: found.map((d: any) => d[part("views")]) }]} />;
  } } },
  widgets: {
    views: { render: async ({ [part("insights")]: insights }: any) => (await insights.get(days))[part("views")] },
    here: { render: async ({ doc, insights, user }) => JSON.stringify([await insights.get(doc.id), await user.voted(doc.id), await user.polled(doc.id, "why")]) },
    best: { render: async ({ insights }) => (await insights.find({ sort: { "votes.hearts": -1 } })).map((p) => p.title + " " + p.votes.hearts).join() },
    sneak: { render: ({ doc, insights }) => insights.add(doc.id, "shares") },
  },
  actions: {
    share: async ({ doc, insights }) => [await insights.add(doc.id, "shares"), await insights.add(doc.id, "shares", 5), await insights.subtract(doc.id, "shares", 2), await insights.subtract(doc.id, "shares", 9)],
    cheat: ({ doc, insights }) => insights.add(doc.id, "views"),
    press: async ({ doc, user, req }) => {
      const { vote, why } = req.form();
      return vote ? user[vote](doc.id) : user.poll(doc.id, why, "why");
    },
    unclear: ({ doc, user }) => user.poll(doc.id, "clear"),
    top: async ({ req, [part("content")]: content, [part("insights")]: insights }: any) => {
      const sort = { [req.form().by]: -1 } as const;
      const order = { ["insights." + req.form().by]: -1 } as const;
      return [await insights.find({ sort }), await content.posts.find({ sort: order })].map((l) => l.length);
    },
    order: ({ [part("content")]: content }: any) => content.posts.find({ sort: { "insights.reads": -1 } }),
    all: async ({ doc, [part("insights")]: insights }: any) => [
      await insights.get({ query: { type: "posts" } }),
      await insights.get(doc.id, days),
      await insights.find({ ...days, by: "page" }),
    ],
  },
});`,
    });
  const now = "2026-03-02T12:00:00Z";
  const text = (html: string) => html.replaceAll("&quot;", '"');

  it("lets an admin page chart views, once the owner allows it, but never a widget", async () => {
    const t = await testPlugin(counts("readers"), { now });
    t.views({ day: "2026-03-01" }, { day: "2026-03-01" }, {});
    const html = await t.adminPage("stats");
    expect(html).toContain('aria-label="Views: Views 3 in all, 2026-03-01 to 2026-03-02"');
    expect(await t.adminPage("stats", { from: "2026-03-02" })).toContain("Views 1 in all");
    await expect(t.widget("views")).rejects.toThrow(/a page can't show that/);

    const without = await testPlugin(counts("readers"), { approved: [] });
    await expect(without.adminPage("stats")).rejects.toThrow(/waiting for your approval/);
  });

  it("gives a plugin its own without any permission, and nothing else", async () => {
    const t = await testPlugin(counts(), { now });
    const soup = t.add("posts", { title: "Soup", slug: "soup" });
    const tea = t.add("posts", { title: "Tea", slug: "tea" });
    const at = { page: soup };
    const one = { ...at, name: "one" };
    expect(await t.action("share", {}, one)).toEqual([1, 6, 4, 0]);
    expect(await t.action("press", { vote: "vote" }, one)).toBe(true);
    expect(await t.action("press", { vote: "vote" }, { ...at, name: "two" })).toBe(true);
    await t.action("press", { vote: "vote" }, { page: tea, name: "two" });
    await t.action("press", { why: "clear" }, one);
    await t.action("press", { why: "more" }, one);
    const mine = { shares: 0, votes: { hearts: 2 }, polls: { why: { more: 1 }, stars: {} } };
    expect(text(await t.widget("here", one))).toContain(JSON.stringify([mine, true, "more"]));
    expect(text(await t.widget("here", at))).toContain(JSON.stringify([mine, false, null]));
    expect(await t.widget("best")).toContain("Soup 2,Tea 1");
    await t.action("press", { vote: "unvote" }, one);
    expect(text(await t.widget("here", one))).toContain('{"hearts":1}');
  });

  it("refuses what it counts about readers until that's allowed, and what nobody declared", async () => {
    const t = await testPlugin(counts(), { now });
    const page = t.add("posts", { title: "Soup", slug: "soup" });
    const at = { page, name: "one" };
    await expect(t.adminPage("stats")).rejects.toThrow(/see how often pages are read/);
    await expect(t.action("press", { why: "rude" }, at)).rejects.toThrow(/`choices`/);
    const u = await testPlugin(counts(), { now });
    const other = u.add("posts", { title: "Soup", slug: "soup" });
    await expect(u.action("cheat", {}, { ...at, page: other })).rejects.toThrow(
      /can't be added to/,
    );
    await expect(u.action("unclear", {}, { ...at, page: other })).rejects.toThrow(/say which/);
    const v = await testPlugin(counts(), { now });
    const third = v.add("posts", { title: "Soup", slug: "soup" });
    await expect(v.widget("sneak", { page: third })).rejects.toThrow(/page or a check/);
  });

  it("puts things in order only by what the plugin may read", async () => {
    const t = await testPlugin(counts("posts"), { now });
    const page = t.add("posts", { title: "Soup", slug: "soup" });
    await t.action("press", { vote: "vote" }, { page, name: "one" });
    expect(await t.action("top", { by: "votes.hearts" })).toEqual([1, 1]);
    for (const by of ["views", "likes", "votes.reactions:hearts"])
      await expect(t.action("top", { by })).rejects.toThrow(
        /needs { can: \["see"\], tables: \["readers"\] }/,
      );
    await expect(t.action("order")).rejects.toThrow(
      /needs { can: \["see"\], tables: \["readers"\] }/,
    );
    const may = await testPlugin(counts("posts", "readers"), { now });
    may.add("posts", { title: "Soup", slug: "soup" });
    expect(await may.action("order")).toHaveLength(1);
  });

  it("can't load with a name that means two things, or be asked about nothing", async () => {
    const says = (what: string) =>
      folder({
        "plugin.ts": `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({ name: "counts", version: "1.0.0", description: "For tests.", ${what} });`,
      });
    const choices = 'choices: ["a", "b"]';
    await expect(
      loadPlugin(says(`votes: { why: {} }, polls: { why: { ${choices} } }`)),
    ).rejects.toThrow(/in both `votes` and `polls`/);
    await expect(loadPlugin(says("insights: { views: {} }"))).rejects.toThrow(/can't be called/);
    const t = await testPlugin(says("actions: { all: ({ insights }) => insights.get(undefined) }"));
    await expect(t.action("all")).rejects.toThrow(/needs the id/);
  });

  it("adds up several items, some days and each page", async () => {
    const t = await testPlugin(counts("readers"), { now });
    const page = t.add("posts", { title: "Soup", slug: "soup" });
    t.views({ documentId: page.id, day: "2026-03-01" }, { documentId: page.id }, {});
    const at = { page, name: "one" };
    await t.action("press", { vote: "vote" }, at);
    await t.action("press", { why: "more" }, at);
    await t.action("share", {}, at);
    const [posts, days, pages] = (await t.action("all", {}, at)) as unknown as Record<
      string,
      unknown
    >[][];
    expect(posts).toEqual({
      views: 2,
      reads: 0,
      likes: 2,
      shares: 0,
      votes: { hearts: 1 },
      polls: { why: { more: 1 }, stars: {} },
    });
    expect(days).toEqual({ views: 2, reads: 0, seconds: 60, depth: 100, shares: 0 });
    expect(pages).toMatchObject([
      { page: page.id, id: page.id, title: "Soup", url: "/blog/soup", views: 2, shares: 0 },
      { page: "/", url: "/", views: 1 },
    ]);
  });
});

it("tells a plugin the site's name, and which day it is there", async () => {
  const dir = folder({
    "plugin.ts": `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "today",
  version: "1.0.0",
  description: "For tests.",
  permissions: [],
  widgets: { today: { render: ({ today, settings }: any) => today + " " + settings.site.title } },
});`,
  });
  const t = await testPlugin(dir, { now: "2026-03-02T01:00:00Z" });
  t.add("site", { title: "Away", timezone: "America/Chicago" });
  expect(await t.widget("today")).toContain("2026-03-01 Away");
});
