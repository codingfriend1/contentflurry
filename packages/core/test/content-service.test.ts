import { f, type } from "@contentflurry/schema";
import type { Item } from "@contentflurry/schema/content";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  ContentService,
  InsightsService,
  openDatabase,
  type Principal,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };

let broker: Broker;
const content = (p = owner, options = {}) => new ContentService(broker, p, options).client();
const titles = (items: Item[]) => items.map((item) => item.title);

beforeEach(async () => {
  broker = new Broker({
    db: openDatabase(":memory:"),
    confirmChanges: false,
    types: {
      orders: type.collection({
        titleField: "email",
        fields: {
          email: f.text({ indexed: true }),
          total: f.number({ indexed: true }),
          paid: f.boolean({ indexed: true }),
        },
      }),
    },
  });
  const { categories, posts, tags } = content();
  const dinner = await categories?.create({ name: "Dinner", slug: "dinner" });
  const tea = await tags?.create({ name: "Tea", slug: "tea" });
  await categories?.publish(dinner?.id ?? "");
  await tags?.publish(tea?.id ?? "");
  for (const [title, day, more] of [
    ["Soup", 1, { categories: [dinner?.id], tags: [tea?.id] }],
    ["Pie", 2, { categories: [dinner?.id] }],
    ["Roses", 3, {}],
  ] as const) {
    const data = { title, slug: title.toLowerCase(), publishedAt: `2026-12-0${day}T00:00:00.000Z` };
    await posts?.publish((await posts.create({ ...data, ...more })).id);
  }
  await posts?.create({ title: "Unfinished", slug: "unfinished" });
});

describe("content", () => {
  it("refuses an option that isn't one, so a slip never means everything", async () => {
    // biome-ignore lint/suspicious/noExplicitAny: what someone writes without types
    const posts = content().posts as any;
    const find = (...options: unknown[]) => posts.find(...options);
    await expect(find({ slug: "soup" }).remove()).rejects.toThrow(/goes in `query`.*slug/);
    await expect(find({ titel: "Soup" }).update({ title: "x" })).rejects.toThrow(/query: { title/);
    await expect(find({ where: { slug: "soup" } })).rejects.toThrow(/goes in `query`/);
    await expect(find({ limt: 3 })).rejects.toThrow(/Did you mean `limit`/);
    expect(() => find({}, { limit: 3 })).toThrow(/takes one object/);
    await expect(find({ query: { titel: "Soup" } })).rejects.toThrow(/Did you mean `title`/);
    await expect(content().post?.find()).rejects.toThrow(/Did you mean `posts`/);
    // biome-ignore lint/suspicious/noExplicitAny: as above
    await expect(content().comments.find({ stauts: "x" } as any)).rejects.toThrow(
      /isn't an option/,
    );
    expect(await find({ drafts: true }).count()).toBe(4);
  });

  it("finds, sorts, skips and limits", async () => {
    const { posts } = content(visitor);
    const sort = { publishedAt: -1 } as const;
    expect(titles((await posts?.find({ sort })) ?? [])).toEqual(["Roses", "Pie", "Soup"]);
    expect(titles((await posts?.find({ sort, skip: 1, limit: 1 })) ?? [])).toEqual(["Pie"]);
    expect(await posts?.find({ limit: 0 })).toEqual([]);
    expect(await posts?.find().count()).toBe(3);
  });

  it("takes MongoDB's words, also through links", async () => {
    const { posts, orders } = content();
    const found = async (query: object) =>
      titles((await posts?.find({ query: query as never, sort: { publishedAt: 1 } })) ?? []);
    expect(await found({ publishedAt: { $gt: "2026-12-01T12" } })).toEqual(["Pie", "Roses"]);
    expect(await found({ publishedAt: { $gte: "2026-12-02", $lt: "2026-12-03" } })).toEqual([
      "Pie",
    ]);
    expect(await found({ slug: { $in: ["soup", "roses"] } })).toEqual(["Soup", "Roses"]);
    expect(await found({ slug: { $ne: "soup" } })).toEqual(["Pie", "Roses"]);
    expect(await found({ categories: { slug: "dinner" } })).toEqual(["Soup", "Pie"]);
    expect(
      await found({ categories: { slug: { $in: ["dinner"] } }, tags: { $exists: false } }),
    ).toEqual(["Pie"]);
    const id = (await content().categories?.get({ query: { slug: "dinner" } }))?.id ?? "";
    expect(await found({ categories: { $ne: id } })).toEqual(["Roses"]);
    expect(await found({ categories: { $in: [id] } })).toEqual(["Soup", "Pie"]);
    expect(await found({ status: "draft" })).toEqual(["Unfinished"]);
    expect(await found({ status: "published" })).toEqual(["Soup", "Pie", "Roses"]);
    await orders?.create({ email: "a@example.com", total: 5, paid: true });
    await orders?.create({ email: "b@example.com", total: 50 });
    expect(
      await orders?.find({ query: { total: { $lte: 5 }, paid: { $in: [true] } } }),
    ).toMatchObject([{ email: "a@example.com" }]);
    expect(await orders?.find({ query: { paid: { $ne: true } } }).count()).toBe(1);
  });

  it("gets one, with its fields on it, or null", async () => {
    const { posts } = content(visitor);
    const soup = await posts?.get({ query: { slug: "soup" } });
    expect(soup).toMatchObject({
      title: "Soup",
      type: "posts",
      slug: "soup",
      url: "/blog/soup",
      status: "published",
    });
    expect(soup?.editedAt).toBeTruthy();
    expect(await posts?.get(soup?.id ?? "")).toEqual(soup);
    expect(await posts?.get("nothing")).toBeNull();
    expect(await posts?.get({ query: { slug: "unfinished" } })).toBeNull();
    // An id of something else isn't a post.
    const dinner = await content().categories?.get({ query: { slug: "dinner" } });
    expect(await posts?.get(dinner?.id ?? "")).toBeNull();
    await expect(content().posts?.update(dinner?.id ?? "", { title: "X" })).rejects.toMatchObject({
      code: "CF-DOC001",
    });
  });

  it("updates one, or makes it when it isn't there", async () => {
    const { posts, orders } = content();
    const there = await posts?.get({ query: { slug: "soup" } });
    const changed = await posts?.upsert({ query: { slug: "soup" } }, { title: "Hot soup" });
    expect(changed).toMatchObject({ id: there?.id, title: "Hot soup", slug: "soup" });
    // What's live waits for `publish`, as with any change.
    expect((await posts?.get(there?.id ?? ""))?.title).toBe("Soup");

    const stew = { query: { slug: "stew" } };
    const made = await posts?.upsert(stew, { title: "Stew" });
    expect(made).toMatchObject({ title: "Stew", slug: "stew", status: "draft" });
    // It's a draft, and still found the next time.
    expect((await posts?.upsert(stew, { title: "Old stew" }))?.id).toBe(made?.id);
    expect(await posts?.find({ query: { slug: "stew" }, drafts: true }).count()).toBe(1);

    const all = await Promise.all(
      [1, 2, 3].map((total) => orders?.upsert({ query: { email: "a@example.com" } }, { total })),
    );
    expect(new Set(all.map((order) => order?.id)).size).toBe(1);
    expect(await orders?.find()).toMatchObject([{ email: "a@example.com", total: 3 }]);
  });

  it("finds one the way it was made", async () => {
    const { posts, tags } = content();
    const about = { query: { slug: "stew" } };
    const made = await posts?.upsert(about, { title: "Stew" });
    // One of several, by itself in the query and in a list on the item.
    const tea = (await tags?.get({ query: { slug: "tea" } }))?.id ?? "";
    const tagged = { query: { tags: tea, slug: "mint" } };
    expect((await posts?.upsert(tagged, { title: "Mint" }))?.tags).toEqual([tea]);
    // What's in the trash isn't there.
    await posts?.remove(made?.id ?? "");
    expect((await posts?.upsert(about, {}))?.id).not.toBe(made?.id);
    // Each language has its own.
    const french = await posts?.upsert(about, {}, { locale: "fr" });
    expect((await posts?.upsert(about, {}, { locale: "fr" }))?.id).toBe(french?.id);
    expect((await posts?.upsert(about, {}))?.id).not.toBe(french?.id);
  });

  it("never makes another one each time", async () => {
    // biome-ignore lint/suspicious/noExplicitAny: what someone writes without types
    const { posts } = content() as any;
    const before = await posts.find({ drafts: true }).count();
    await expect(posts.upsert({ query: { slug: "a" } }, { slug: "b", title: "B" })).rejects.toThrow(
      /next time would make another/,
    );
    await expect(posts.upsert({ query: { slug: "soup" } }, { slug: "b" })).rejects.toThrow(
      /next time would make another/,
    );
    await expect(posts.upsert({ query: { slug: { $ne: "a" } } }, {})).rejects.toThrow(
      /plain value/,
    );
    await expect(posts.upsert({ query: { id: "a" } }, {})).rejects.toThrow(/its `id`/);
    await expect(posts.upsert("a", { title: "B" })).rejects.toThrow(/say what it has/);
    await expect(posts.upsert({ query: {} }, { title: "B" })).rejects.toThrow(/say what it has/);
    await expect(posts.upsert({ query: { titel: "B" } }, {})).rejects.toThrow(/`title`/);
    // Who sees no drafts can't know whether it's there.
    const { posts: theirs } = content(visitor);
    await expect(theirs?.upsert({ query: { slug: "unfinished" } }, {})).rejects.toMatchObject({
      code: "CF-AUTH001",
    });
    expect(await posts.find({ drafts: true }).count()).toBe(before);
    expect((await posts.get({ query: { slug: "soup" }, drafts: true })).title).toBe("Soup");
  });

  it("brings the fields and links that are asked for", async () => {
    const { posts } = content(visitor);
    const query = { slug: "soup" };
    const of = async (options: object) =>
      Object.keys((await posts?.get({ query, ...options })) ?? {});
    const site = ["id", "type", "slug", "url", "status", "editedAt", "version"];
    expect(await of({ fields: { title: true } })).toEqual(["title", ...site]);
    expect(await of({ fields: { title: true, body: false } })).toEqual(["title", ...site]);
    const all = await of({});
    expect(await of({ fields: { title: false } })).toEqual(all.filter((name) => name !== "title"));
    const soup = await posts?.get({
      query,
      fields: { title: true },
      with: { categories: { fields: { name: true } }, tags: true },
    });
    expect(soup?.categories).toMatchObject([{ name: "Dinner", url: "/category/dinner" }]);
    expect(soup?.tags[0]).toMatchObject({ name: "Tea" });
    expect(titles(await soup?.categories[0].related("posts"))).toEqual(
      expect.arrayContaining(["Soup", "Pie"]),
    );
    expect(await soup?.related("tags")).toMatchObject([{ name: "Tea" }]);
    expect(JSON.parse(JSON.stringify(soup))).not.toHaveProperty("related");
  });

  it("brings what links to each item, such as each category's posts", async () => {
    const { categories, tags } = content();
    const list = await categories?.find({
      with: { posts: { fields: { title: true }, sort: { publishedAt: -1 } } },
    });
    expect(titles(list?.[0]?.posts ?? [])).toEqual(["Pie", "Soup"]);
    const tea = (await tags?.find({ with: { posts: true } }))?.[0];
    expect(titles(tea?.posts ?? [])).toEqual(["Soup"]);
    // A visitor gets only what's live, as with `related`.
    const shown = await content(visitor).categories?.find({
      with: { posts: { limit: 1, sort: { publishedAt: -1 } } },
    });
    expect(titles(shown?.[0]?.posts ?? [])).toEqual(["Pie"]);
  });

  it("has none of what a kind can't link to, so one layout can draw several", async () => {
    const { pages } = content();
    const { id } = (await pages?.create({ title: "About", slug: "about" })) ?? { id: "" };
    const about = await pages?.get(id, { drafts: true, with: { categories: true } });
    expect(about?.categories).toEqual([]);
    expect(await about?.related("tags")).toEqual([]);
    await expect(about?.related("tagz")).rejects.toThrow("tagz");
    await expect(pages?.find({ with: { tagz: true } })).rejects.toThrow("tagz");
  });

  it("works out words, a summary and embeds without giving the text", async () => {
    const { posts } = content();
    const text = { type: "paragraph", content: [{ type: "text", text: "Hot lentil soup." }] };
    const read = await posts?.get({ query: { slug: "soup" } }, { drafts: true });
    await posts?.update(
      { query: { slug: "soup" } },
      { body: { type: "doc", content: [text] } },
      { version: read?.version },
    );
    const [soup] =
      (await posts?.find({
        query: { slug: "soup" },
        drafts: true,
        fields: { words: true, summary: true },
      })) ?? [];
    expect(soup).toMatchObject({ words: 3, summary: "Hot lentil soup." });
    expect(soup).not.toHaveProperty("body");
    expect(await posts?.get({ query: { slug: "soup" } })).not.toHaveProperty("words");
  });

  it("says who made it and what's said about it", async () => {
    const by = broker.staff.create(owner, { name: "ada", publicName: "Ada", role: "editor" }).id;
    const { id } = broker.createDraft(owner, "posts", { title: "Hers", slug: "hers" }, { by });
    const post = await content().posts?.get(id, { drafts: true });
    expect(await post?.related("authors")).toEqual([{ name: "Ada" }]);
    expect(await post?.related("comments")).toEqual([]);
    const [found] = (await content().posts?.find({ drafts: true, with: { authors: true } })) ?? [];
    expect(found).toMatchObject({ authors: [{ name: "Ada" }] });
    expect(JSON.stringify(found)).not.toContain(by);
  });

  it("changes one, or everything that matches", async () => {
    const { posts } = content();
    const read = await posts?.get({ query: { slug: "soup" } }, { drafts: true });
    const soup = await posts?.update(
      { query: { slug: "soup" } },
      { title: "Broth" },
      { version: read?.version },
    );
    expect(soup).toMatchObject({ title: "Broth", status: "published_with_changes" });
    expect(await content(visitor).posts?.get(soup?.id ?? "")).toMatchObject({
      title: "Soup",
      status: "published",
    });
    const dinner = { categories: { slug: "dinner" } };
    expect(await posts?.find({ query: dinner }).update({ excerpt: "Food" })).toBe(2);
    expect(await posts?.find({ query: { status: "published_with_changes" } }).publish()).toBe(2);
    expect(
      titles(
        (await content(visitor).posts?.find({ query: dinner, sort: { publishedAt: 1 } })) ?? [],
      ),
    ).toEqual(["Broth", "Pie"]);
    expect(await posts?.find({ query: dinner, limit: 1 }).remove()).toBe(1);
    expect(await posts?.find({ query: dinner }).count()).toBe(1);
    expect(await posts?.remove({ query: { slug: "roses" } })).toMatchObject({ title: "Roses" });
    expect(broker.trash.find(owner)).toHaveLength(2);
  });

  it("goes back to an earlier version, which waits to be published", async () => {
    const { posts } = content();
    const soup = await posts?.get({ query: { slug: "soup" } });
    const again = await posts?.update(
      soup?.id ?? "",
      { title: "Soup, again" },
      { version: soup?.version },
    );
    await posts?.publish(again?.id ?? "");
    const [now, before] = (await posts?.versions(soup?.id ?? "")) ?? [];
    expect(now?.published).toBe(true);
    expect(await posts?.version(soup?.id ?? "", before?.id ?? "")).toMatchObject({ title: "Soup" });
    await expect(posts?.version(soup?.id ?? "", "")).rejects.toThrow(/which version/);
    const draft = await posts?.revert({ query: { slug: "soup" } }, before?.id ?? "");
    expect(draft?.title).toBe("Soup");
    // What's live stays until it's published.
    expect((await content(visitor).posts?.get(soup?.id ?? ""))?.title).toBe("Soup, again");
    await expect(posts?.revert(soup?.id ?? "", "")).rejects.toThrow(/which version/);
    await expect(content(visitor).posts?.versions(soup?.id ?? "")).rejects.toThrow();
  });

  it("changes every match or none, and draws pages again once it's saved", async () => {
    const { posts } = content();
    const told: string[][] = [];
    broker.onPublicChange((tags) => told.push(tags));
    // The second can't go live without a title.
    await posts?.create({ slug: "untitled" });
    await expect(posts?.find({ query: { status: "draft" } }).publish()).rejects.toThrow();
    expect(await posts?.find({ query: { status: "draft" } }).count()).toBe(2);
    expect(told).toEqual([]);
    await posts?.find({ query: { slug: "unfinished", status: "draft" } }).publish();
    expect(told).toHaveLength(1);
  });

  it("lets nobody do more than the broker does", async () => {
    const { posts, orders } = content(visitor);
    await expect(posts?.find({ query: { status: "draft" } })).rejects.toMatchObject({
      code: "CF-AUTH001",
    });
    await expect(posts?.find({ drafts: true })).rejects.toMatchObject({ code: "CF-AUTH001" });
    await expect(posts?.create({ title: "X" })).rejects.toMatchObject({ code: "CF-AUTH001" });
    await expect(posts?.find().remove()).rejects.toMatchObject({ code: "CF-AUTH001" });
    await expect(orders?.find()).rejects.toMatchObject({ code: "CF-AUTH001" });
    expect(await posts?.find().count()).toBe(3);
    // Nothing was changed, and the log still says who tried.
    expect(JSON.stringify(broker.activity.find(owner))).toContain("request.denied");
    const before = broker.activity.find(owner).total;
    await expect(posts?.find().remove()).rejects.toMatchObject({ code: "CF-AUTH001" });
    expect(broker.activity.find(owner).total).toBe(before + 1);
  });

  it("doesn't log that a plugin may not see readers when it never asked", async () => {
    const plugin: Principal = {
      id: "plugin:demo",
      kind: "plugin",
      name: "demo",
      roles: [],
      permissions: [{ tables: ["posts"], can: ["see"], whose: "any", fields: ["all"], if: true }],
    };
    const before = broker.activity.find(owner).total;
    const insights = new InsightsService(broker, plugin);
    expect(await content(plugin, { insights }).posts?.find()).toHaveLength(3);
    expect(broker.activity.find(owner).total).toBe(before);
  });

  it("says what's wrong with a question, and never guesses", async () => {
    const { posts, nothing } = content();
    const wrong = async (options: object, code = "CF-QRY006") =>
      expect(posts?.find(options as never)).rejects.toMatchObject({ code });
    await wrong({ query: { slug: { $gt: undefined } } }, "CF-QRY005");
    await wrong({ query: { slug: { $where: "1" } } }, "CF-QRY005");
    await wrong({ query: { slug: { $in: [{}] } } }, "CF-QRY005");
    await wrong({ query: { categories: { $gt: "a" } } }, "CF-QRY005");
    await wrong({ query: { excerpt: "a" } }, "CF-QRY001");
    await wrong({ query: "slug" });
    await wrong({ sort: { publishedAt: "desc" } });
    await wrong({ limit: "5; DROP TABLE documents" });
    await wrong({ fields: ["title"] });
    await wrong({ with: { title: true } });
    await expect(posts?.update(undefined as never, {})).rejects.toMatchObject({
      code: "CF-QRY006",
    });
    await expect(nothing?.find()).rejects.toMatchObject({ code: "CF-DOC005" });
  });

  it("says what was looked at, so a page is drawn again when that changes", async () => {
    const seen = new Set<string>();
    const { posts } = content(visitor, {
      onRead: (tag: string) => seen.add(tag),
      insights: new InsightsService(broker, visitor, { all: true }),
    });
    const [soup] =
      (await posts?.find({
        query: { categories: { slug: "dinner" }, slug: "soup" },
        with: { tags: true },
      })) ?? [];
    expect([...seen]).toEqual(
      expect.arrayContaining([
        "type:posts",
        "type:categories",
        "type:tags",
        `doc:${soup?.id}`,
        `doc:${soup?.tags[0].id}`,
      ]),
    );
    await posts?.find({ sort: { "insights.reads": -1 } });
    expect(seen).toContain("insights:by:reads");
  });
});
