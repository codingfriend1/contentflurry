import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, type NewApiKey, type Principal, readEnv } from "@contentflurry/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";
import { apiLimits, siteApi } from "../src/web-api/api.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

let site: Site;
let lines: string[];
const open = async (env: Record<string, string> = {}) => {
  lines = [];
  site = await createSite(
    fixture,
    readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-api-")), ...env }),
    createLogger({ sink: (line) => lines.push(line) }),
  );
  site.broker.principal(owner);
};
beforeEach(() => open());

const key = (input: Partial<NewApiKey> = {}) =>
  site.broker.keys.create(owner, { name: "Form", roles: ["editor"], days: 30, ...input });
const call = (
  token: string | null,
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string>; origin?: string } = {},
) =>
  site.app.request(`${init.origin ?? "http://localhost"}/api/v1${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...init.headers,
    },
    ...(init.body === undefined
      ? {}
      : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
  });
const post = (slug: string, publish = false) => {
  const doc = site.broker.createDraft(owner, "posts", { title: slug, slug });
  return publish ? site.broker.publish(owner, doc.id) : doc;
};

describe("the way in", () => {
  it("needs a key that works, and says so in a form tools can read", async () => {
    for (const [token, problem] of [
      [null, "Bearer"],
      ["cfk_wrong", 'Bearer error="invalid_token"'],
    ] as const) {
      const res = await call(token, "/me");
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe(problem);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
      expect(await res.json()).toMatchObject({ code: "CF-API003" });
    }
    // Only a key that was sent and refused is worth a line.
    const noted = site.broker.activity
      .find(owner)
      .entries.filter((e) => e.action === "request.key");
    expect(noted).toHaveLength(1);
  });

  it("ignores cookies, so a signed-in browser can't be used to reach it", async () => {
    const session = site.broker.sessions.start(owner.id);
    const res = await call(null, "/me", { headers: { cookie: `cf_session=${session}` } });
    expect(res.status).toBe(401);
  });

  it("lets no other website read it, and is never kept by a cache", async () => {
    const res = await call(key(), "/me", { headers: { origin: "https://evil.example" } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("doesn't take a key in the address, and keeps it out of the log", async () => {
    const token = key();
    expect((await call(null, `/me?access_token=${token}`)).status).toBe(401);
    expect((await call(token, "/me")).status).toBe(200);
    expect(lines.join("\n")).not.toContain(token);
  });

  it("refuses a key sent without https, except on this computer", async () => {
    const token = key();
    const at = (origin: string, headers = {}) => call(token, "/me", { origin, headers });
    expect((await at("http://site.example")).status).toBe(403);
    expect((await at("https://site.example")).status).toBe(200);
    expect((await at("http://site.example", { "x-forwarded-proto": "https" })).status).toBe(200);
    expect((await at("https://site.example", { "x-forwarded-proto": "http" })).status).toBe(403);
    await open({ CONTENTFLURRY_PUBLIC_URL: "https://site.example" });
    expect((await call(key(), "/me", { origin: "http://site.example" })).status).toBe(200);
  });

  it("slows down someone trying keys, and a tool that asks too often", async () => {
    const from = { headers: { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" } };
    for (let i = 0; i < apiLimits.wrongKeys; i++) await call(`cfk_${i}`, "/me", from);
    const res = await call("cfk_more", "/me", from);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    const token = key();
    for (let i = 0; i < apiLimits.perKey; i++) await call(token, "/me");
    expect((await call(token, "/me")).status).toBe(429);
    expect((await call(key(), "/me")).status).toBe(200);
  });

  it("stops as soon as the key is ended", async () => {
    const token = key();
    const [made] = site.broker.keys.find(owner);
    site.broker.keys.end(owner, made?.id as string);
    expect((await call(token, "/me")).status).toBe(401);
  });
});

describe("reading", () => {
  it("says what the key can do, and what content looks like", async () => {
    const me = await (await call(key({ roles: ["writer"] }), "/me")).json();
    expect(me.name).toBe("Form");
    expect(me.content.find((x: { type: string }) => x.type === "posts")).toEqual({
      type: "posts",
      drafts: true,
      create: true,
      write: true,
      publish: false,
    });
    const { types } = await (await call(key(), "/types")).json();
    const names = types.map((t: { type: string }) => t.type);
    expect(names).toContain("posts");
    // The site's settings and design aren't content.
    expect(names).not.toContain("branding");
    expect(names).not.toContain("design");
    const body = types
      .find((t: { type: string }) => t.type === "posts")
      .fields.find((f: { name: string }) => f.name === "body");
    expect(body).toMatchObject({ kind: "richText", format: "markdown" });
  });

  it("gives what's live unless drafts are asked for, and doesn't mention waiting changes", async () => {
    const live = post("live", true);
    post("secret");
    site.broker.updateDraft(owner, live.id, { title: "Next" }, { baseVersionId: live.versionId });
    const viewer = key({ roles: ["writer"] });
    const list = await (await call(viewer, "/content/posts")).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      url: "/blog/live",
      status: "published",
      fields: { title: "live" },
    });
    expect(list.items[0].createdBy).toBeUndefined();
    // An author sees only drafts that are theirs, and this key made none.
    expect((await (await call(viewer, "/content/posts?drafts=true")).json()).items).toEqual([]);
    expect((await call(viewer, `/content/posts/${live.id}?drafts=true`)).status).toBe(403);
    expect((await (await call(key(), "/content/posts?drafts=true")).json()).items).toHaveLength(2);
  });

  it("goes through a long list in steps, without skipping or repeating", async () => {
    const all = Array.from({ length: 5 }, (_, i) => post(`p${i}`, true).id);
    // Ids are in order to the millisecond, so let one pass before anything new is made.
    const made = Date.now();
    while (Date.now() === made);
    const token = key();
    const seen: string[] = [];
    let after = "";
    for (let step = 0; step < 3; step++) {
      const res = await (await call(token, `/content/posts?limit=2&after=${after}`)).json();
      seen.push(...res.items.map((x: { id: string }) => x.id));
      // Something new in between doesn't move the rest along.
      post(`new${step}`, true);
      after = res.next;
    }
    expect(after).toBeNull();
    expect(seen).toEqual(all.sort().reverse());
  });

  it("finds through links, and answers with what they lead to", async () => {
    const category = (slug: string, live: boolean) => {
      const { id } = site.broker.createDraft(owner, "categories", { name: slug, slug });
      if (live) site.broker.publish(owner, id);
      return id;
    };
    const [dinner, secret] = [category("dinner", true), category("secret", false)];
    const { id } = site.broker.createDraft(owner, "posts", {
      title: "Soup",
      slug: "soup",
      categories: [dinner, secret],
    });
    site.broker.publish(owner, id);
    post("other", true);
    const token = key();
    const found = async (query: string) =>
      (await (await call(token, `/content/posts?${query}`)).json()).items;
    const [soup, ...more] = await found("query[categories.slug]=dinner&with=categories,tags");
    expect(more).toEqual([]);
    expect(soup).toMatchObject({
      id,
      author: expect.any(String),
      linked: { tags: [], categories: [{ id: dinner }] },
    });
    expect(soup.linked.categories).toHaveLength(1);
    expect(await found("query[categories.slug]=secret")).toEqual([]);
    expect(await found("query[categories.slug]=dinner")).not.toEqual([
      expect.objectContaining({ linked: expect.anything() }),
    ]);
    const alone = await (await call(token, `/content/posts/${id}?with=categories`)).json();
    expect(alone.linked).toEqual({ categories: soup.linked.categories });
    for (const bad of ["with=title", "with=constructor", "query[title.slug]=x"])
      expect((await call(token, `/content/posts?${bad}`)).status, bad).toBe(400);
  });

  it("filters by a field, and refuses what it doesn't understand", async () => {
    post("one", true);
    post("two", true);
    const token = key();
    const res = await (await call(token, "/content/posts?query[slug]=two")).json();
    expect(res.items.map((x: { fields: { slug: string } }) => x.fields.slug)).toEqual(["two"]);
    for (const bad of [
      "limit=0",
      "limit=x",
      "drafts=old",
      "query[excerpt]=x",
      "query[nope]=x",
      "filter[slug]=two",
      "version=draft",
    ])
      expect((await call(token, `/content/posts?${bad}`)).status, bad).toBe(400);
    for (const gone of ["/content/design", "/content/nope", "/nope", "/content/posts/nope"])
      expect((await call(token, gone)).status, gone).toBe(404);
    const page = site.broker.createDraft(owner, "pages", { title: "A", slug: "a" });
    expect((await call(token, `/content/posts/${page.id}?drafts=true`)).status).toBe(404);
  });
});

describe("writing", () => {
  it("makes a draft from Markdown that waits for a person", async () => {
    const token = key();
    const res = await call(token, "/content/posts", {
      body: { fields: { title: "Hello", slug: "hello", body: "Some **bold** text" } },
    });
    expect(res.status).toBe(201);
    const made = await res.json();
    expect(res.headers.get("etag")).toBe(`"${made.version}"`);
    expect(made).toMatchObject({ status: "draft", fields: { title: "Hello" } });
    expect(made.fields.body).toContain("**bold**");
    expect((await call(token, `/content/posts/${made.id}`)).status).toBe(404);
    const refused = await call(token, `/content/posts/${made.id}/publish`, {
      method: "POST",
      headers: { "If-Match": `"${made.version}"` },
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "CF-API002" });
  });

  it("changes only what's sent, and never over a newer version", async () => {
    const token = key({ publish: true });
    const doc = post("hello");
    const change = (body: unknown, version?: string) =>
      call(token, `/content/posts/${doc.id}`, {
        method: "PATCH",
        body,
        headers: version ? { "If-Match": `"${version}"` } : {},
      });
    expect((await change({ fields: { title: "A" } })).status).toBe(428);
    const res = await change({ fields: { title: "A" } }, doc.versionId);
    expect(res.status).toBe(200);
    const next = await res.json();
    expect(next.fields).toMatchObject({ title: "A", slug: "hello" });
    expect((await change({ fields: { title: "B" } }, doc.versionId)).status).toBe(412);

    const publish = (version: string) =>
      call(token, `/content/posts/${doc.id}/publish`, {
        method: "POST",
        headers: { "If-Match": `"${version}"` },
      });
    expect((await publish(doc.versionId)).status).toBe(412);
    expect((await publish(next.version)).status).toBe(200);
    expect((await call(token, `/content/posts/${doc.id}`)).status).toBe(200);
  });

  it("refuses a body it can't use, and raw HTML in formatted text", async () => {
    const token = key();
    const html = {
      type: "doc",
      content: [{ type: "legacyHtml", attrs: { sanitizedHtml: "<b>x</b>" } }],
    };
    for (const body of [
      "{",
      "[]",
      { title: "x" },
      { fields: [] },
      { fields: { body: html } },
      { fields: { title: { $ne: "" } } },
    ])
      expect((await call(token, "/content/posts", { body })).status).toBe(400);
    const form = { headers: { "Content-Type": "text/plain" } };
    expect((await call(token, "/content/posts", { body: "{}", ...form })).status).toBe(400);
    expect(
      (await call(token, "/content/posts", { body: { fields: { title: 5, nope: 1 } } })).status,
    ).toBe(422);
    const big = { fields: { title: "x".repeat(apiLimits.bodyBytes) } };
    expect((await call(token, "/content/posts", { body: big })).status).toBe(413);
  });

  it("has no way to delete", async () => {
    const doc = post("keep", true);
    const res = await call(key({ publish: true }), `/content/posts/${doc.id}`, {
      method: "DELETE",
    });
    expect(res.status).toBe(404);
    expect(site.broker.get(owner, doc.id).id).toBe(doc.id);
  });
});

const photo = (name = "garden-rows") =>
  new Uint8Array(
    readFileSync(new URL(`../../../examples/demo/images/${name}.webp`, import.meta.url)),
  );
const add = (token: string, query = "?filename=garden.webp", body: Uint8Array = photo()) =>
  site.app.request(`http://localhost/api/v1/media${query}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/webp" },
    body: body as BodyInit,
  });

describe("images", () => {
  it("are added as they are, found, read and described", async () => {
    const token = key();
    const res = await add(token, "?filename=garden.webp&alt=Rows%20of%20garlic");
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string; url: string };
    expect(made).toMatchObject({
      filename: "garden.webp",
      type: "image/webp",
      alt: "Rows of garlic",
      public: false,
    });
    expect((await site.app.request(made.url)).status).toBe(404);
    // The same picture again is the one that's there.
    expect((await add(token)).status).toBe(200);
    await add(token, "?filename=bread.webp", photo("bread-dawn"));

    const list = async (query: string) =>
      (await (await call(token, `/media${query}`)).json()) as {
        items: { id: string; filename: string }[];
        next: string | null;
        total: number;
      };
    expect((await list("?search=garlic")).items.map((m) => m.id)).toEqual([made.id]);
    expect((await list("?missingAlt=true")).items.map((m) => m.filename)).toEqual(["bread.webp"]);
    expect((await call(token, "/media?q=garlic")).status).toBe(400);
    const first = await list("?limit=1");
    expect(first).toMatchObject({ total: 2, items: [{ filename: "bread.webp" }] });
    expect(await list(`?limit=1&after=${first.next}`)).toMatchObject({
      next: null,
      items: [{ id: made.id }],
    });

    const file = await call(token, `/media/${made.id}/file`);
    expect(file.headers.get("content-type")).toBe("image/webp");
    expect((await file.arrayBuffer()).byteLength).toBeGreaterThan(100);
    const changed = await call(token, `/media/${made.id}`, {
      method: "PATCH",
      body: { alt: "Garlic in rows" },
    });
    expect(await changed.json()).toMatchObject({ alt: "Garlic in rows" });
    expect((await call(token, `/media/${made.id}`, { method: "DELETE" })).status).toBe(404);
  });

  it("on a live page are described only by a key that may publish there", async () => {
    const token = key();
    const { id } = (await (await add(token)).json()) as { id: string };
    const doc = site.broker.createDraft(owner, "posts", { title: "Garlic", slug: "g", cover: id });
    const describeIt = (t: string) =>
      call(t, `/media/${id}`, { method: "PATCH", body: { alt: "Garlic" } });
    expect((await describeIt(token)).status).toBe(200);
    site.broker.publish(owner, doc.id);
    const refused = await describeIt(token);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "CF-MED006" });
    expect((await describeIt(key({ publish: true }))).status).toBe(200);
  });

  it("stay out of reach where the key's roles don't allow them", async () => {
    const { id } = (await (await add(key())).json()) as { id: string };
    const viewer = key({ roles: ["reviewer"] });
    expect((await call(viewer, `/media/${id}`)).status).toBe(200);
    expect((await add(viewer)).status).toBe(403);
    // This one only reads what's live, so it isn't told about a picture nobody can see yet.
    const role = site.broker.roles.create(owner, {
      name: "Reader",
      permissions: [
        { can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: { published: true } },
      ],
    }).id;
    const reader = key({ roles: [role] });
    expect((await call(reader, `/media/${id}`)).status).toBe(404);
    expect(await (await call(reader, "/media")).json()).toMatchObject({ items: [], total: 0 });
    const doc = site.broker.createDraft(owner, "posts", { title: "Garlic", slug: "g", cover: id });
    site.broker.publish(owner, doc.id);
    expect((await call(reader, `/media/${id}`)).status).toBe(200);
    expect(await (await call(reader, "/media")).json()).toMatchObject({ total: 1 });
  });

  it("can be PDFs too", async () => {
    const res = await add(key(), "?filename=notes.pdf", new TextEncoder().encode("%PDF-1.7"));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ type: "application/pdf", filename: "notes.pdf" });
  });

  it("are refused when they're neither images nor PDFs", async () => {
    const res = await add(key(), "?filename=x.webp", new TextEncoder().encode("<svg onload=x>"));
    expect(res.status).toBe(415);
    expect(await res.json()).toMatchObject({ code: "CF-MED012" });
  });
});

describe("search", () => {
  it("finds live pages, with the words that matched, and never a draft", async () => {
    post("planting-garlic", true);
    post("garlic-secrets");
    const res = await call(key(), "/search?q=garlic");
    const body = (await res.json()) as { items: { fields: { slug: string }; snippet: string }[] };
    expect(body.items.map((x) => x.fields.slug)).toEqual(["planting-garlic"]);
    expect(body.items[0]?.snippet).toContain("*garlic*");
    expect((await call(key(), "/search")).status).toBe(400);
  });
});

describe("the description of the API", () => {
  type Schema = { properties: Record<string, Record<string, unknown>> };
  type Description = {
    servers: { url: string }[];
    paths: Record<string, Record<string, { operationId: string; responses: object }>>;
    components: { schemas: Record<string, Schema> };
  };
  const describeFor = async (token: string) => {
    const res = await call(token, "/openapi.json");
    expect(res.status).toBe(200);
    return (await res.json()) as Description;
  };

  it("has every address the API has, and nothing that isn't there", async () => {
    const api = await describeFor(key({ publish: true }));
    const routes = siteApi({ broker: site.broker, gate: async (_c, next) => next() })
      .routes.filter((r) => r.method !== "ALL")
      .map((r) => `${r.method} ${r.path.replace(":type", "posts").replace(":id", "{id}")}`);
    const described = Object.entries(api.paths)
      .filter(([path]) => !path.startsWith("/content/") || /^\/content\/posts(\/|$)/.test(path))
      .flatMap(([path, methods]) => Object.keys(methods).map((m) => `${m.toUpperCase()} ${path}`));
    expect(described.sort()).toEqual([...new Set(routes)].sort());
    const ids = Object.values(api.paths).flatMap((m) => Object.values(m).map((o) => o.operationId));
    expect(new Set(ids).size).toBe(ids.length);
    // Every part it points to is there.
    for (const [, name] of JSON.stringify(api).matchAll(/"#\/components\/schemas\/([^"]+)"/g))
      expect(Object.keys(api.components.schemas)).toContain(name);
    expect(api.servers).toEqual([{ url: "http://localhost/api/v1" }]);
  });

  it("says what each field holds, and matches what the API answers with", async () => {
    const token = key();
    const { paths, components } = await describeFor(token);
    const fields = components.schemas["posts.fields"]?.properties ?? {};
    expect(fields.body?.anyOf).toEqual([
      { type: "string", contentMediaType: "text/markdown" },
      { type: "null" },
    ]);
    expect(fields.categories).toMatchObject({
      anyOf: [{ type: "array", items: { type: "string", format: "uuid" } }, { type: "null" }],
      description: expect.stringContaining("`categories`"),
    });
    expect(JSON.stringify(paths["/content/posts"]?.get)).toContain('"query[slug]"');
    const answer = await (await call(token, `/content/posts/${post("hello", true).id}`)).json();
    expect(Object.keys(answer).sort()).toEqual(
      Object.keys(components.schemas.posts?.properties ?? {}).sort(),
    );
    for (const name of Object.keys(answer.fields)) expect(fields).toHaveProperty(name);
  });

  it("holds only what the key can see and do", async () => {
    const role = site.broker.roles.create(owner, {
      name: "Titles",
      permissions: [{ can: ["see"], tables: ["posts"], fields: ["title"], whose: "any", if: true }],
    }).id;
    const api = await describeFor(key({ roles: [role] }));
    const fields = Object.keys(api.components.schemas["posts.fields"]?.properties ?? {});
    expect(fields).toContain("title");
    expect(fields).not.toContain("body");
    expect(Object.keys(api.paths["/content/posts"] ?? {})).toEqual(["get"]);
    expect(api.paths["/content/posts/{id}/publish"]).toBeUndefined();
    expect((await call(null, "/openapi.json")).status).toBe(401);
  });

  it("opens for someone signed in to the admin, and nothing else does", async () => {
    const Cookie = `cf_session=${site.broker.sessions.start(owner.id)}`;
    const res = await call(null, "/openapi.json", { headers: { Cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect((await res.json()).paths).toHaveProperty("/content/posts");
    for (const path of ["/me", "/types", "/content/posts", "/media", "/search?q=a"])
      expect((await call(null, path, { headers: { Cookie } })).status, path).toBe(401);
    expect((await call(null, "/openapi.json", { headers: { Cookie }, body: {} })).status).toBe(401);
    // A key that's sent is the one that counts, and a made-up sign-in is none.
    expect((await call("wrong", "/openapi.json", { headers: { Cookie } })).status).toBe(401);
    const madeUp = { headers: { Cookie: "cf_session=made-up" } };
    expect((await call(null, "/openapi.json", madeUp)).status).toBe(401);
  });

  it("gives the site's public address", async () => {
    await open({ CONTENTFLURRY_PUBLIC_URL: "https://example.com" });
    const res = await call(key(), "/openapi.json", { origin: "https://example.com" });
    expect((await res.json()).servers).toEqual([{ url: "https://example.com/api/v1" }]);
  });
});
