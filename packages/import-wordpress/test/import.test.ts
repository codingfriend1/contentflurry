import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Broker, openDatabase, type Principal } from "@contentflurry/core";
import { beforeEach, describe, expect, it } from "vitest";
import { type Fetcher, importWordPress, readWordPress, writersOf } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4]);
const site = "https://old.example";

/** A tiny WordPress site, served the way its REST API answers. */
function fakeWordPress(extraPost = false): { fetcher: Fetcher; requests: string[] } {
  const posts = [
    {
      id: 10,
      slug: "on-grace",
      link: `${site}/articles/on-grace/`,
      title: { rendered: "On grace &amp; truth" },
      content: {
        rendered: `<p>See <a href="${site}/about/">about</a> and <a href="${site}/articles/on-peace/#top">peace</a>.</p>
          <p><img src="${site}/wp-content/uploads/2024/01/coin-300x200.jpg" alt="Coin"></p>
          <p><img src="${site}/wp-content/uploads/extra.png" alt="Extra"></p>`,
      },
      excerpt: { rendered: "<p>About grace [&hellip;]</p>" },
      date: "2024-03-03T23:06:07",
      date_gmt: "2024-03-03T23:06:07",
      featured_media: 50,
      categories: [2],
      tags: [3],
    },
    {
      id: 11,
      slug: "on-peace",
      link: `${site}/articles/on-peace/`,
      title: { rendered: "On peace" },
      content: { rendered: "<p>Peace.</p>" },
      excerpt: { rendered: "" },
      date_gmt: "2024-03-05T00:00:00",
      featured_media: 0,
      categories: [2],
      tags: [],
    },
  ];
  if (extraPost) {
    posts.push({
      ...posts[1],
      id: 12,
      slug: "on-hope",
      link: `${site}/articles/on-hope/`,
      title: { rendered: "On hope" },
    } as (typeof posts)[number]);
  }
  const routes: Record<string, unknown> = {
    "/wp-json/": {
      name: "Old &amp; Gold",
      description: "A blog",
      timezone_string: "America/Chicago",
      site_icon: 50,
      namespaces: ["oembed/1.0", "wp/v2"],
    },
    "/wp-json/wp/v2/categories": [
      {
        id: 2,
        slug: "faith",
        name: "Faith",
        description: "",
        link: `${site}/articles/category/faith/`,
      },
    ],
    "/wp-json/wp/v2/tags": [{ id: 3, slug: "hope", name: "Hope", link: `${site}/tag/hope/` }],
    "/wp-json/wp/v2/pages": [
      {
        id: 20,
        slug: "about",
        link: `${site}/about/`,
        title: { rendered: "About" },
        content: { rendered: "<p>Hi</p>" },
        excerpt: { rendered: "" },
        parent: 0,
      },
    ],
    "/wp-json/wp/v2/posts": posts,
    "/wp-json/wp/v2/types": {
      post: { name: "Posts", rest_base: "posts", rest_namespace: "wp/v2" },
      book: { name: "Books", rest_base: "library", rest_namespace: "wp/v2" },
      wp_block: { name: "Patterns", rest_base: "blocks", rest_namespace: "wp/v2" },
      popup: { name: "Popups", rest_base: "popups", rest_namespace: "wp/v2" },
      odd: { name: "Odd", rest_base: "../../admin", rest_namespace: "wp/v2" },
    },
    "/wp-json/wp/v2/popups": [{ id: 70, slug: "hi", link: `${site}/?popup=hi` }],
    "/wp-json/wp/v2/library": [
      {
        id: 60,
        slug: "emma",
        link: `${site}/books/emma/`,
        title: { rendered: "Emma" },
        content: { rendered: "<p>Clever</p>" },
        date: "2024-03-01T00:00:00",
        date_gmt: "2024-03-01T06:00:00",
      },
    ],
    "/wp-json/wp/v2/media": [
      {
        id: 50,
        source_url: `${site}/wp-content/uploads/2024/01/coin.jpg`,
        mime_type: "image/jpeg",
        alt_text: "A coin",
        media_details: {
          width: 900,
          height: 600,
          sizes: { medium: { source_url: `${site}/wp-content/uploads/2024/01/coin-300x200.jpg` } },
        },
      },
      { id: 51, source_url: `${site}/wp-content/uploads/talk.mp3`, mime_type: "audio/mpeg" },
    ],
  };
  const files: Record<string, Uint8Array> = {
    "/wp-content/uploads/2024/01/coin.jpg": jpeg,
    "/wp-content/uploads/extra.png": png,
    "/": new TextEncoder().encode(`<html><body><header>
      <nav class="footer-links" aria-label="Social"><ul><li><a href="https://social.example/">Social</a></li></ul></nav>
      <nav id="site-nav" aria-label="Main"><ul>
        <li class="has-sub"><details><summary>Articles</summary><ul>
          <li><a href="${site}/articles/on-grace/">On grace <span class="count">4</span></a></li>
          <li><a href="${site}/articles/missing/">Gone</a></li>
        </ul></details></li>
        <li><a href="${site}/about/">About <span class="screen-reader-text">me</span></a></li>
        <li><a href="https://elsewhere.example/shop">Shop &amp; more</a></li>
      </ul></nav></header></body></html>`),
  };
  const requests: string[] = [];
  const fetcher: Fetcher = async (raw) => {
    requests.push(raw);
    const url = new URL(raw);
    const headers = new Headers({ "x-wp-totalpages": "1" });
    if (url.pathname in routes) {
      return {
        url: raw,
        status: 200,
        headers,
        bytes: new TextEncoder().encode(JSON.stringify(routes[url.pathname])),
      };
    }
    const file = files[url.pathname];
    return file
      ? { url: raw, status: 200, headers, bytes: file }
      : { url: raw, status: 404, headers, bytes: new Uint8Array() };
  };
  return { fetcher, requests };
}

let broker: Broker;
beforeEach(() => {
  broker = new Broker({
    db: openDatabase(":memory:"),
    mediaDir: mkdtempSync(join(tmpdir(), "cf-import-")),
  });
});

/** The same site, with people and comments. */
function withComments(
  comments: Record<string, unknown>[],
  users: unknown[] | null = [
    { id: 7, name: "Ruth &amp; Co", slug: "admin", description: "Writes." },
  ],
) {
  const { fetcher } = fakeWordPress();
  const talk: Fetcher = async (raw, options) => {
    const { pathname } = new URL(raw);
    const res = await fetcher(raw, options);
    const answer = (value: unknown) => ({
      ...res,
      status: 200,
      bytes: new TextEncoder().encode(JSON.stringify(value)),
    });
    if (pathname.endsWith("/users")) return users ? answer(users) : { ...res, status: 401 };
    if (pathname.endsWith("/comments")) return answer(comments);
    if (pathname.endsWith("/posts"))
      return answer(
        (JSON.parse(new TextDecoder().decode(res.bytes)) as { id: number }[]).map((post) => ({
          ...post,
          author: 7,
          comment_status: post.id === 11 ? "closed" : "open",
        })),
      );
    return res;
  };
  return talk;
}
const said = (id: number, more: Record<string, unknown> = {}) => ({
  id,
  post: 10,
  parent: 0,
  author: 0,
  author_name: "Ann",
  author_url: "https://ann.example",
  author_avatar_urls: { 96: "https://avatars.example/abc" },
  date: "2024-03-05T09:00:00",
  content: { rendered: `<p>Comment ${id}</p>` },
  type: "comment",
  status: "approved",
  ...more,
});

describe("WordPress import", () => {
  it("gives each old author's posts to who was chosen, or else to whoever imports", async () => {
    const fetcher = withComments([]);
    const old = await readWordPress(broker, owner, site, fetcher);
    const [ruth, ...others] = writersOf(old);
    expect(ruth).toMatchObject({ id: 7, name: "Ruth & Co", items: [{ id: 10 }, { id: 11 }] });
    expect(others).toEqual([]);
    const person = broker.staff.create(owner, {
      name: "Ruth",
      publicName: "Ruth & Co",
      role: "writer",
    }).id;
    await importWordPress(broker, owner, old, { fetcher, authors: new Map([[7, person]]) });
    const by = (b: Broker) => {
      const [post] = b.find(owner, "posts", { query: { slug: "on-grace" }, drafts: true });
      return [post?.createdBy, b.staff.byline(String(post?.createdBy))];
    };
    expect(by(broker)).toEqual([person, "Ruth & Co"]);

    const mine = new Broker({
      db: openDatabase(":memory:"),
      mediaDir: mkdtempSync(join(tmpdir(), "cf-import-")),
    });
    mine.principal(owner);
    await importWordPress(mine, owner, site, { fetcher });
    expect(by(mine)).toEqual([owner.id, "Owner"]);
  });

  it("doesn't take an email address for a name, or a name the site keeps to itself", async () => {
    const named = async (users: { id: number; name: string }[] | null) =>
      writersOf(await readWordPress(broker, owner, site, withComments([], users)))[0]?.name;
    expect(await named([{ id: 7, name: "ruth@example.com" }])).toBe("");
    expect(await named(null)).toBe("");
    const guest: Principal = { id: "user:g", kind: "user", name: "Guest" };
    await expect(readWordPress(broker, guest, site, withComments([]))).rejects.toThrow(
      /not allowed/,
    );
  });

  it("brings comments as they showed there, and nothing else about who wrote them", async () => {
    const comments = [
      said(1, {
        content: {
          rendered:
            '<p>One<br />\ntwo <a href="https://spam.example" onclick="x()">here</a></p>\n<p>Three <img class="emoji" alt="🙂" src="https://s.w.org/x.svg"><script>bad()</script></p>',
        },
      }),
      said(2, { parent: 1, author: 7, author_name: "Ruth" }),
      said(3, { parent: 2, author_name: "ben@example.com" }),
      said(4, { type: "pingback", author_name: "Other site" }),
      said(5, { post: 999 }),
      said(6, { status: "hold" }),
      said(7, { author: 55, author_name: "A subscriber" }),
    ];
    const report = await importWordPress(broker, owner, site, {
      fetcher: withComments(comments),
      publish: true,
    });
    expect(report.counts.comments.created).toBe(4);
    expect(report.steps.map((s) => s.about)).toEqual(["comments"]);
    const id = String(broker.bySlug(owner, "posts", "on-grace")?.id);
    expect(broker.comments.forPage(id)).toBeNull();

    broker.mail.save(owner, "secret", {
      host: "smtp.example.com",
      port: 465,
      password: "pw",
      fromAddress: "site@example.com",
      topics: [],
    });
    broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 3 });
    broker.comments.saveSettings(owner, { types: ["posts"], approve: "first" });
    const shown = broker.comments.forPage(id);
    expect(shown?.threads).toMatchObject([
      {
        name: "Ann",
        text: "One\ntwo here\n\nThree 🙂",
        at: "2024-03-05T15:00:00.000Z",
        role: null,
        replies: [
          { name: "Ruth", role: "author" },
          { name: "", role: null },
        ],
      },
      { name: "A subscriber", role: null },
    ]);
    for (const kept of ["ann.example", "avatars", "ben@", "spam.example"])
      expect(JSON.stringify(shown)).not.toContain(kept);
    expect(broker.comments.isClosed(id)).toBe(false);
    const closed = String(broker.bySlug(owner, "posts", "on-peace")?.id);
    expect(broker.comments.isClosed(closed)).toBe(true);

    // Again: one that was removed here stays removed, and a new answer finds its place.
    const gone = shown?.threads[1]?.id ?? "";
    broker.comments.remove(owner, gone);
    broker.comments.setClosed(owner, closed, false);
    const again = await importWordPress(broker, owner, site, {
      fetcher: withComments([...comments, said(8, { parent: 3 })]),
      publish: true,
    });
    expect(again.counts.comments).toEqual({ created: 1, alreadyImported: 4, failed: 0 });
    expect(broker.comments.forPage(id)?.threads).toHaveLength(1);
    expect(broker.comments.forPage(id)?.threads[0]?.replies).toHaveLength(3);
    expect(broker.comments.isClosed(closed)).toBe(false);
  });

  it("leaves comments there when asked", async () => {
    const report = await importWordPress(broker, owner, site, {
      fetcher: withComments([said(1)]),
      comments: false,
    });
    expect(report.counts.comments.created).toBe(0);
  });

  it("copies posts, pages, terms, images and the site title, and publishes them", async () => {
    const { fetcher } = fakeWordPress();
    const report = await importWordPress(broker, owner, "old.example/", { fetcher, publish: true });
    expect(report.site).toEqual({ title: "Old & Gold", tagline: "A blog", url: site });
    expect(report.counts.posts.created).toBe(2);
    expect(report.counts.pages.created).toBe(1);
    expect(report.counts.categories.created).toBe(1);
    expect(report.counts.tags.created).toBe(1);
    expect(report.counts.images.created).toBe(2);
    expect(report.notes.some((n) => n.includes("1 non-image file"))).toBe(true);

    const post = broker.bySlug(owner, "posts", "on-grace");
    expect(post?.status).toBe("published");
    expect(post?.data).toMatchObject({
      title: "On grace & truth",
      excerpt: "About grace",
      publishedAt: "2024-03-04T05:06:07.000Z",
    });
    const cover = broker.images.get(owner, String(post?.data.cover));
    expect(cover).toMatchObject({ alt: "A coin", width: 900, height: 600, mime: "image/jpeg" });
    expect(post?.data.categories).toEqual([broker.bySlug(owner, "categories", "faith")?.id]);
    expect(post?.data.tags).toEqual([broker.bySlug(owner, "tags", "hope")?.id]);

    // Links and images in content point at the new site.
    const body = JSON.stringify(post?.data.body);
    expect(body).toContain('"href":"/about"');
    expect(body).toContain('"href":"/articles/on-peace#top"');
    expect(body).toContain(`"src":"${cover?.url}"`);
    expect(body).toMatch(/"src":"\/media\/[0-9a-f-]{36}\/extra\.png"/);

    expect(broker.find(owner, "branding", { limit: 1 })[0]?.data).toEqual({
      title: "Old & Gold",
      tagline: "A blog",
      timezone: "America/Chicago",
      icon: cover?.id,
    });
  });

  it("keeps old addresses working", async () => {
    const { fetcher } = fakeWordPress();
    await importWordPress(broker, owner, site, { fetcher, publish: true });
    const cover = broker.images.get(
      owner,
      String(broker.bySlug(owner, "posts", "on-grace")?.data.cover),
    );
    expect(broker.paths.resolve(owner, "/articles/on-grace/")).toEqual({
      kind: "redirect",
      to: "/articles/on-grace",
      status: 301,
    });
    expect(broker.paths.resolve(owner, "/about/")).toEqual({
      kind: "redirect",
      to: "/about",
      status: 301,
    });
    expect(broker.paths.resolve(owner, "/articles/category/faith/")).toEqual({
      kind: "redirect",
      to: "/articles/category/faith",
      status: 301,
    });
    expect(broker.paths.resolve(owner, "/wp-content/uploads/2024/01/coin-300x200.jpg")).toEqual({
      kind: "redirect",
      to: cover?.url,
      status: 301,
    });
    expect(broker.paths.resolve(owner, "/about").kind).toBe("document");
  });

  it("can run again: only new items are added", async () => {
    await importWordPress(broker, owner, site, { fetcher: fakeWordPress().fetcher, publish: true });
    const { fetcher, requests } = fakeWordPress(true);
    const again = await importWordPress(broker, owner, site, { fetcher, publish: true });
    expect(again.counts.posts).toEqual({ created: 1, alreadyImported: 2, failed: 0 });
    expect(again.counts.images.created).toBe(0);
    // Images imported before aren't downloaded again.
    expect(requests.some((r) => r.endsWith("coin.jpg"))).toBe(false);
    expect(broker.find(owner, "posts", { limit: 10 })).toHaveLength(3);
  });

  it("keeps the old site's addresses on a new site", async () => {
    const report = await importWordPress(broker, owner, site, {
      fetcher: fakeWordPress().fetcher,
      publish: true,
    });
    expect(broker.paths.resolve(owner, "/articles/on-grace").kind).toBe("document");
    expect(broker.paths.resolve(owner, "/articles/category/faith").kind).toBe("document");
    expect(broker.paths.resolve(owner, "/tag/hope").kind).toBe("document");
    expect(report.notes.join()).toContain("Posts keep their addresses from the old site");
  });

  it("leaves the addresses alone on a site that has posts, or whose owner chose", async () => {
    broker.createDraft(owner, "posts", { title: "Mine", slug: "mine" });
    broker.addresses.update(owner, { categories: "subjects" });
    await importWordPress(broker, owner, site, { fetcher: fakeWordPress().fetcher, publish: true });
    expect(broker.paths.resolve(owner, "/articles/on-grace/")).toMatchObject({
      to: "/blog/on-grace",
    });
    expect(broker.paths.resolve(owner, "/articles/category/faith/")).toMatchObject({
      to: "/subjects/faith",
    });
  });

  it("doesn't touch the owner's own page when an imported one wants its address", async () => {
    const mine = broker.publish(
      owner,
      broker.createDraft(owner, "pages", { title: "Mine", slug: "about" }).id,
    );
    const report = await importWordPress(broker, owner, site, {
      fetcher: fakeWordPress().fetcher,
      publish: true,
    });
    expect(report.counts.pages).toEqual({ created: 1, alreadyImported: 0, failed: 0 });
    expect(broker.bySlug(owner, "pages", "about")?.id).toBe(mine.id);
    expect(broker.bySlug(owner, "pages", "about-2")?.data.title).toBe("About");
    expect(broker.paths.resolve(owner, "/about/")).toEqual({
      kind: "redirect",
      to: "/about-2",
      status: 301,
    });
    expect(report.notes.some((n) => n.includes("“about-2”"))).toBe(true);
    const again = await importWordPress(broker, owner, site, {
      fetcher: fakeWordPress().fetcher,
      publish: true,
    });
    expect(again.counts.pages).toEqual({ created: 0, alreadyImported: 1, failed: 0 });
  });

  it("leaves everything as drafts when asked", async () => {
    const report = await importWordPress(broker, owner, site, { fetcher: fakeWordPress().fetcher });
    expect(report.published).toBe(0);
    expect(broker.find(owner, "posts", { limit: 10 })).toHaveLength(0);
    expect(broker.find(owner, "posts", { drafts: true, limit: 10 })).toHaveLength(2);
    expect(report.notes.some((n) => n.includes("arrived as drafts"))).toBe(true);
  });

  it("says plainly when a site isn't WordPress", async () => {
    const fetcher: Fetcher = async (url) => ({
      url,
      status: 200,
      headers: new Headers(),
      bytes: new TextEncoder().encode("<html>"),
    });
    await expect(
      importWordPress(broker, owner, "https://not-wp.example", { fetcher }),
    ).rejects.toThrow(/didn't answer like a WordPress site/);
  });

  it("needs permission to write content", async () => {
    const agent: Principal = { id: "agent:x", kind: "agent", name: "Agent", roles: ["claude"] };
    await expect(
      importWordPress(broker, agent, site, { fetcher: fakeWordPress().fetcher }),
    ).rejects.toThrow(/not allowed/);
  });

  it("imports the main menu from the home page once, with dropdowns and new addresses", async () => {
    const report = await importWordPress(broker, owner, site, {
      fetcher: fakeWordPress().fetcher,
      publish: true,
    });
    const nav = broker.bySlug(owner, "menus", "main");
    expect(nav?.data.items).toEqual([
      {
        label: "Articles",
        children: [
          { label: "On grace", url: "/articles/on-grace" },
          { label: "Gone", url: "/articles/missing/" },
        ],
      },
      { label: "About", url: "/about" },
      { label: "Shop & more", url: "https://elsewhere.example/shop" },
    ]);
    expect(report.notes.some((n) => n.includes("/articles/missing/"))).toBe(true);

    // The owner's edits survive another import.
    const edited = broker.updateDraft(
      owner,
      String(nav?.id),
      { items: [{ label: "Home", url: "/" }] },
      { baseVersionId: String(nav?.versionId) },
    );
    broker.publish(owner, edited.id);
    await importWordPress(broker, owner, site, { fetcher: fakeWordPress().fetcher, publish: true });
    expect(broker.find(owner, "menus", { limit: 5 })).toHaveLength(1);
    expect(broker.bySlug(owner, "menus", "main")?.data.items).toEqual([
      { label: "Home", url: "/" },
    ]);
  });

  it("finds the site's own content types, and leaves what a plugin keeps", async () => {
    const { fetcher } = fakeWordPress();
    const old = await readWordPress(broker, owner, site, fetcher);
    expect(old.kinds.map((k) => [k.type, k.label, k.items.length])).toEqual([["book", "Books", 1]]);
    await importWordPress(broker, owner, old, {
      fetcher,
      publish: true,
      types: new Map([["book", { add: "Book" }]]),
    });
    expect(broker.paths.resolve(owner, "/books/emma")).toMatchObject({ kind: "document" });
  });
});
