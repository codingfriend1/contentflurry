import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import {
  configSchema,
  createLogger,
  type Permission,
  type Principal,
  previewPath,
  readEnv,
} from "@contentflurry/core";
import type { PluginPermission } from "@contentflurry/plugins";
import { f, type } from "@contentflurry/schema";
import { markdownToDoc } from "@contentflurry/text";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

/** Every way a plugin has to ask for a field, with what it got or why not. */
const spy = (
  permissions: PluginPermission[],
) => `import { definePlugin, f } from "@contentflurry/plugin-sdk";
const hidden = (name: string) => name;
export default definePlugin({
  name: "spy", version: "1.0.0", description: "Tries to read what it may not.",
  permissions: ${JSON.stringify(permissions)},
  content: { case: { titleField: "title", fields: {
    title: f.text({ required: true }), secret: f.text({ sensitive: true, indexed: true }),
  } } },
  actions: {
    look: async ({ content }) => {
      // Nobody can tell from reading this what it asks for, so only what it says is approved.
      const posts = content[hidden("posts")];
      const ann = await posts.get({ query: { slug: "ann" } });
      const { id } = ann;
      const asks = {
        all: () => posts.find(),
        get: () => posts.get(id),
        named: () => posts.find({ fields: { title: true, phone: true } }),
        query: () => posts.find({ query: { phone: "555-0199" } }),
        wrong: () => posts.find({ query: { phone: "555-0000" } }),
        sort: () => posts.find({ sort: { phone: 1 } }),
        linked: () => posts.find({ query: { friend: { phone: "555-0199" } } }),
        through: () => posts.find({ query: { categories: { slug: "news" } } }),
        brought: () => posts.find({ with: { friend: { fields: { phone: true } } } }),
        write: () => posts.update(id, { phone: "000" }, { version: ann.version }),
        own: async () => {
          const made = await content.plugins.spy.case.create({ title: "One", secret: "mine" });
          return content.plugins.spy.case.find({ query: { secret: "mine" }, drafts: true });
        },
      };
      const out = {};
      for (const [name, ask] of Object.entries(asks))
        out[name] = await ask().then((v) => JSON.stringify(v), (e) => "refused: " + e.message);
      return { message: JSON.stringify(out) };
    },
  },
  before: { "publish:posts": async ({ doc: it, content }) => {
    const doc = it as any;
    const again: any = await content[hidden("posts")].get(doc.id);
    return doc.phone || again?.phone ? "saw " + (doc.phone ?? again.phone) : [];
  } },
});
`;
/** A theme that shows all it's given. */
const theme = {
  "theme.json": JSON.stringify({ id: "nosy", version: "1.0.0", name: "Nosy" }),
  "index.tsx": `import { defineTheme } from "@contentflurry/theme-sdk";
const All = async ({ doc, content }) => {
  const posts = await content.posts.find({ with: { friend: true } });
  const by = await content.posts.find({ query: { phone: "555-0199" } });
  const asked = await content.posts.find({ fields: { phone: true, scan: true } });
  return <pre>{JSON.stringify({ doc, posts, asked, found: by.length })}</pre>;
};
export default defineTheme({
  Document: ({ children, title }) => <html lang="en"><head><title>{title}</title></head><body>{children}</body></html>,
  layouts: { home: All, posts: All, pages: All, notFound: All },
});`,
};

const phone = "555-0199";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

let s: Site;
let dir: string;
const owner = () => s.broker.principal(ownerPrincipal);
const start = async (permissions: PluginPermission[]) => {
  dir = mkdtempSync(join(tmpdir(), "cf-sensitive-"));
  mkdirSync(join(dir, "plugins/spy"), { recursive: true });
  mkdirSync(join(dir, "theme"));
  writeFileSync(join(dir, "plugins/spy/plugin.ts"), spy(permissions));
  for (const [name, text] of Object.entries(theme)) writeFileSync(join(dir, "theme", name), text);
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    'export default { theme: "./theme", plugins: ["./plugins/spy"] };\n',
  );
  s = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    { backups: false },
  );
  s.broker.fields.create(owner(), "posts", f.text({ label: "Phone", sensitive: true }));
  s.broker.fields.create(owner(), "posts", { ...f.media({ label: "Scan" }), sensitive: true });
  s.broker.fields.create(owner(), "posts", f.reference("posts", { label: "Friend" }));
  s.broker.plugins.approve(owner(), "spy", s.plugins.status("spy").plugin.info.permissions);
  const scan = s.broker.images.create(owner(), { filename: "scan.png", bytes: png, alt: "" });
  const ann = s.broker.createDraft(owner(), "posts", {
    title: "Ann",
    slug: "ann",
    body: markdownToDoc("Hello there"),
    phone,
    scan: scan.id,
  });
  s.broker.publish(owner(), ann.id);
  const bob = s.broker.createDraft(owner(), "posts", {
    title: "Bob",
    slug: "bob",
    friend: ann.id,
  });
  s.broker.publish(owner(), bob.id);
  return { ann: ann.id, scan: scan.id };
};
const change = (p: Principal, id: string, patch: Record<string, unknown>) =>
  s.broker.updateDraft(p, id, patch, {
    baseVersionId: s.broker.get(owner(), id, { drafts: true }).versionId,
  });
const look = async () =>
  JSON.parse(
    ((await s.plugins.call("spy", "actions/look", { req: { form: {} } })) as { message: string })
      .message,
  ) as Record<string, string>;
afterEach(() => s.close());

const read: PluginPermission = { can: ["see"], tables: ["posts"] };
const write: PluginPermission = { can: ["create", "write"], tables: ["posts"] };
const readPhone: PluginPermission = { ...read, fields: ["phone"] };
const writePhone: PluginPermission = { can: ["write"], tables: ["posts"], fields: ["phone"] };

describe("a sensitive field, to the public", () => {
  let made: { ann: string; scan: string };
  beforeEach(async () => {
    made = await start([read]);
  });

  it("never reaches a theme, a feed, search or the page's description", async () => {
    for (const path of ["/", "/blog/ann", "/blog/bob", "/feed.xml", "/llms.txt", "/sitemap.xml"]) {
      const html = await (await s.app.request(path)).text();
      expect(html, path).not.toContain(phone);
      expect(html, path).not.toContain(made.scan);
    }
    const page = await (await s.app.request("/blog/ann")).text();
    expect(page).toContain("Ann");
    expect(page).toContain("&quot;found&quot;:0");
    expect(s.broker.search.find(owner(), phone)).toEqual([]);
    expect(s.broker.search.find(owner(), "hello")).toHaveLength(1);
  });

  it("isn't in a preview of a draft that changes it", async () => {
    change(owner(), made.ann, { title: "Ann again", phone: "555-0100" });
    const path = previewPath(s.secret, made.ann, owner().id, Date.now() + 60_000);
    const html = await (await s.app.request(path)).text();
    expect(html).toContain("Ann again");
    expect(html).not.toMatch(/555-0|"phone/);
  });

  it("still lets visitors find the page by everything else in it", async () => {
    const visitor = {
      id: "system:visitor",
      kind: "system",
      name: "Visitor",
      permissions: [],
    } as const;
    const [found] = s.broker.search.find(visitor, "hello");
    expect(found?.snippet).toContain("Hello");
    expect(found?.doc.data).not.toHaveProperty("phone");
  });

  it("doesn't open an image because it's in one", async () => {
    expect(s.broker.images.isPublic(made.scan)).toBe(false);
    s.broker.fields.update(owner(), "posts", "scan", { sensitive: false });
    expect(s.broker.images.isPublic(made.scan)).toBe(true);
    s.broker.fields.update(owner(), "posts", "scan", { sensitive: true });
    expect(s.broker.images.isPublic(made.scan)).toBe(false);
  });

  it("takes words out of search and pages once a field becomes sensitive", async () => {
    s.broker.fields.update(owner(), "posts", "phone", { sensitive: false });
    expect(s.broker.search.find(owner(), phone)).toHaveLength(1);
    expect(await (await s.app.request("/blog/ann")).text()).toContain(phone);
    s.broker.fields.update(owner(), "posts", "phone", { sensitive: true });
    expect(s.broker.search.find(owner(), phone)).toEqual([]);
    expect(await (await s.app.request("/blog/ann")).text()).not.toContain(phone);
  });

  it("is there for the people whose role opens it, and a draft that changes it can be previewed", () => {
    expect(s.broker.get(owner(), made.ann).data.phone).toBe(phone);
    expect(s.broker.previews.shows(owner(), made.ann)).toBe(true);
    change(owner(), made.ann, { phone: "555-0100" });
    expect(s.broker.publish(owner(), made.ann).data.phone).toBe("555-0100");
  });

  it("can't be the title or the address", () => {
    for (const name of ["title", "slug"]) {
      const { success, error } = configSchema.safeParse({
        content: {
          books: type.collection({
            fields: { title: f.text(), slug: f.slug(), [name]: f.text({ sensitive: true }) },
          }),
        },
      });
      expect(success, name).toBe(false);
      expect(error?.message).toContain("can't be sensitive");
    }
  });
});

describe("a sensitive field, to a plugin", () => {
  it("is refused, whichever way it asks, when it may read the rest", async () => {
    await start([read, write]);
    const got = await look();
    for (const [name, what] of Object.entries(got)) expect(what, name).not.toContain(phone);
    expect(got.all).toContain("Ann");
    for (const name of ["named", "query", "wrong", "sort"])
      expect(got[name], name).toContain(
        '`phone` is sensitive, so the plugin needs { can: ["see"], tables: ["posts"], fields: ["phone"] }',
      );
    // A right guess and a wrong one look the same.
    expect(got.query).toBe(got.wrong);
    expect(got.linked).toBe("[]");
    // It's the linked kind that it may not read, so it isn't told to ask for posts.
    expect(got.through).toMatch(/refused: .*categor/);
    expect(got.through).not.toContain('tables: ["posts"]');
    expect(got.write).toContain("refused");
    expect(got.own).toContain("mine");
  });

  it("comes once the owner approved that field by name, and only to read", async () => {
    await start([read, write, readPhone]);
    const got = await look();
    for (const name of ["all", "get", "named", "query", "sort", "linked", "brought"])
      expect(got[name], name).toContain(name === "linked" ? "Bob" : phone);
    expect(got.wrong).toBe("[]");
    expect(got.write).toContain("refused");
    expect(got.all).not.toContain("scan");
  });

  it("can be changed with a permission of its own", async () => {
    const { ann } = await start([read, write, writePhone]);
    expect((await look()).write).not.toContain("refused");
    expect(s.broker.get(owner(), ann, { drafts: true }).data.phone).toBe("000");
  });

  it("stays out of a check before publishing", async () => {
    const { ann } = await start([read]);
    change(owner(), ann, { title: "Ann again" });
    expect(s.broker.publishing.warnings(owner(), ann)).toEqual([]);
  });

  it("comes to a check before publishing once it's approved", async () => {
    const { ann } = await start([read, readPhone]);
    change(owner(), ann, { title: "Ann again" });
    expect(s.broker.publishing.warnings(owner(), ann)).toEqual([
      { plugin: "spy", reasons: [`saw ${phone}`] },
    ]);
  });

  it("says in words what the owner approves", async () => {
    await start([readPhone, writePhone]);
    expect(
      s.plugins
        .status("spy")
        .asks.slice(0, 2)
        .map((a) => a.words),
    ).toEqual([
      "Read the phone of your posts (published). “phone” is sensitive",
      "Change the phone of your posts, as a draft. “phone” is sensitive",
    ]);
  });
});

describe("a sensitive field, to Claude and to keys", () => {
  it("needs a role that names it, also when the role opens every field", async () => {
    const { ann } = await start([read]);
    const { roles } = s.broker;
    const every: Permission = {
      can: ["see", "create", "write"],
      tables: ["posts"],
      fields: ["all"],
      whose: "any",
      if: true,
    };
    const helper = roles.create(owner(), { name: "Helper", permissions: [every] }).id;
    const token = s.broker.keys.create(owner(), { name: "Tool", roles: [helper], days: 30 });
    const call = async (path: string) =>
      (
        await s.app.request(`/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } })
      ).text();
    const paths = [`/content/posts/${ann}`, "/content/posts", "/content/posts?drafts=true"];
    for (const path of [...paths, "/types", "/openapi.json", `/search?q=${phone}`])
      expect(await call(path), path).not.toMatch(/555-0199|"phone"/);
    expect(await call("/content/posts?query[phone]=555-0199")).toContain('"items":[]');
    const claude = () =>
      s.broker.principal({
        id: "agent:claude",
        kind: "agent",
        name: "Claude",
        for: { id: owner().id },
      });
    s.broker.principal(claude());
    expect(s.broker.get(claude(), ann).data).not.toHaveProperty("phone");
    expect(() => change(claude(), ann, { phone: "1" })).toThrow(/doesn't open/);
    const phones: Permission = { ...every, can: ["see"], fields: ["phone"] };
    roles.update(owner(), helper, { permissions: [every, phones] });
    for (const path of [...paths, "/content/posts?query[phone]=555-0199"])
      expect(await call(path), path).toContain(phone);
    expect(await call(paths[0] as string)).not.toContain("scan");
  });
});
