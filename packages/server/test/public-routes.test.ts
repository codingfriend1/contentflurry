import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const owner = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] } as const;

async function site(dir = fixture, more: Record<string, string> = {}) {
  const env = readEnv({
    CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-public-")),
    ...more,
  });
  const s = await createSite(dir, env, createLogger({ sink: () => {} }));
  const info = s.broker.createDraft(owner, "branding", { title: "Fixture & Co", tagline: "Notes" });
  s.broker.publish(owner, info.id);
  const post = s.broker.createDraft(owner, "posts", {
    title: "Grace <today>",
    slug: "grace",
    excerpt: "A short note on grace.",
    publishedAt: "2026-12-01T10:00:00.000Z",
  });
  s.broker.publish(owner, post.id);
  s.broker.createDraft(owner, "posts", { title: "Secret draft", slug: "secret" });
  return s;
}

describe("public-site basics", () => {
  it("draws an HTML block cleaned, and never what a document says is clean", async () => {
    const { app, broker } = await site();
    const doc = broker.createDraft(owner, "posts", {
      title: "Raw",
      slug: "raw",
      body: {
        type: "doc",
        content: [
          {
            type: "legacyHtml",
            attrs: {
              html: `<b onclick="x()">one</b><script>bad()</script><cf-slot name="footer"></cf-slot><img src="https://a.example/x.png" onerror="x()">`,
              sanitizedHtml: "<form>two</form>",
            },
          },
          { type: "paragraph", content: [{ type: "text", text: "Still here" }] },
        ],
      },
    });
    broker.publish(owner, doc.id);
    const page = await (await app.request("http://localhost/blog/raw")).text();
    expect(page).toContain("Still here");
    expect(page).toContain('<div class="html-block"><b>one</b><img src="https://a.example/x.png"');
    expect(page).not.toMatch(/<form>two|bad\(\)|onclick|onerror/);
    // Its words count for search and the page's description.
    expect(page).toContain('<meta name="description" content="one Still here">');
    expect(broker.search.find(owner, "one").map((r) => r.doc.id)).toContain(doc.id);
  });

  it("adds canonical, Open Graph and JSON-LD tags with the site's address", async () => {
    const { app, renderer } = await site();
    const page = await (await app.request("http://localhost/blog/grace")).text();
    expect(page).toContain('<link rel="canonical" href="http://localhost/blog/grace">');
    expect(page).toContain('<meta property="og:title" content="Grace &lt;today&gt;">');
    expect(page).toContain('<meta property="og:description" content="A short note on grace.">');
    expect(page.match(/<meta name="description"/g)?.length ?? 0).toBeLessThanOrEqual(1);
    expect(page).toContain('"@type":"BlogPosting"');
    expect(page).toContain('"headline":"Grace \\u003ctoday>"');
    expect(page).not.toContain("__CF_ORIGIN__");
    const home = await (await app.request("http://localhost/")).text();
    expect(home).toContain('<meta property="og:type" content="website">');
    expect(renderer.feeds.latest().map((i) => i.title)).toEqual(["Grace <today>"]);
  });

  it("tells search engines the trail to a page, its dates and where to search", async () => {
    const { app, broker } = await site();
    const text = async (path: string) => (await app.request(`http://localhost${path}`)).text();
    const soups = broker.createDraft(owner, "categories", { name: "Soups", slug: "soups" });
    broker.publish(owner, soups.id);
    const long = "Warm lentils with onion and a little lemon for a cold night. ".repeat(6);
    const post = broker.createDraft(owner, "posts", {
      title: "Lentil",
      slug: "lentil",
      categories: [soups.id],
      publishedAt: "2026-01-02T03:04:05.000Z",
      body: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: long }] }],
      },
    });
    broker.publish(owner, post.id);
    const page = await text("/blog/lentil");
    expect(page).toContain(
      '<meta property="article:published_time" content="2026-01-02T03:04:05.000Z">',
    );
    expect(page).toContain('<meta property="article:modified_time"');
    expect(page).toContain(
      '"itemListElement":[{"@type":"ListItem","position":1,"name":"Fixture & Co","item":"http://localhost/"},{"@type":"ListItem","position":2,"name":"Soups","item":"http://localhost/category/soups"},{"@type":"ListItem","position":3,"name":"Lentil","item":"http://localhost/blog/lentil"}]',
    );
    // Cut at a word where search results cut it.
    const said = /<meta name="description" content="([^"]*)">/.exec(page)?.[1] ?? "";
    expect(said.length).toBeLessThanOrEqual(155);
    expect(said).toMatch(/ \w+…$/);
    // A category without words of its own still says something.
    expect(await text("/category/soups")).toContain(
      '<meta name="description" content="Everything about Soups on Fixture &amp; Co.">',
    );
    const home = await text("/");
    expect(home).toContain('"@type":"SearchAction"');
    expect(home).toContain('"urlTemplate":"http://localhost/search?q={search_term_string}"');
    expect(home).not.toContain("BreadcrumbList");
    for (const old of ["/wp-sitemap.xml", "/comments/feed/"]) {
      const res = await app.request(`http://localhost${old}`);
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe(
        old.includes("sitemap") ? "/sitemap.xml" : "/feed.xml",
      );
    }
  });

  it("lets a network keep a page a minute, and tells a browser it hasn't changed", async () => {
    const { app, broker } = await site();
    const first = await app.request("http://localhost/blog/grace");
    expect(first.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
    const tag = first.headers.get("etag") ?? "";
    expect(tag).toMatch(/^"[\w-]{27}"$/);
    const again = await app.request("http://localhost/blog/grace", {
      headers: { "If-None-Match": `W/${tag}` },
    });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    const post = broker.bySlug(owner, "posts", "grace") as { id: string; versionId: string };
    broker.updateDraft(owner, post.id, { title: "Mercy" }, { baseVersionId: post.versionId });
    broker.publish(owner, post.id);
    const changed = await app.request("http://localhost/blog/grace", {
      headers: { "If-None-Match": tag },
    });
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(tag);
    // Nothing that isn't there is kept.
    const missing = await app.request("http://localhost/nothing");
    expect(missing.headers.get("cache-control") ?? "").not.toContain("public");
  });

  it("sends the site's name with www, or without, to its own address", async () => {
    const { app } = await site(fixture, { CONTENTFLURRY_PUBLIC_URL: "https://example.com" });
    const res = await app.request("https://www.example.com/blog/grace?x=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://example.com/blog/grace?x=1");
    // Other names, such as the host's own or a check from the server itself, still get the site.
    expect((await app.request("http://localhost/blog/grace")).status).toBe(200);
    expect((await app.request("https://example.hostingersite.com/blog/grace")).status).toBe(200);
    expect((await app.request("https://example.com/blog/grace")).status).toBe(200);
    const back = await site(fixture, { CONTENTFLURRY_PUBLIC_URL: "https://www.example.com" });
    expect((await back.app.request("https://example.com/")).headers.get("location")).toBe(
      "https://www.example.com/",
    );
  });

  it("tells browsers to use only https for a year when the site's address is https", async () => {
    const { app } = await site(fixture, { CONTENTFLURRY_PUBLIC_URL: "https://example.com" });
    for (const path of ["/blog/grace", "/admin", "/nothing"])
      expect(
        (await app.request(`https://example.com${path}`)).headers.get("strict-transport-security"),
      ).toBe("max-age=31536000");
    // Not while trying it out on the computer, where there's no https.
    const local = await site(fixture, { CONTENTFLURRY_PUBLIC_URL: "http://localhost:4321" });
    expect(
      (await local.app.request("http://localhost:4321/blog/grace")).headers.has(
        "strict-transport-security",
      ),
    ).toBe(false);
  });

  it("shows whose site it is on the admin's sign-in page: its logo, or its name", async () => {
    const { app, broker } = await site();
    const signIn = async () => (await app.request("http://localhost/admin")).text();
    expect(await signIn()).toContain('<p class="sign-in-site">Fixture &amp; Co</p>');
    const info = broker.find(owner, "branding", { limit: 1 })[0] as {
      id: string;
      versionId: string;
    };
    const logo = broker.images.create(owner, {
      filename: "logo.png",
      bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4]),
    });
    broker.updateDraft(owner, info.id, { logo: logo.id }, { baseVersionId: info.versionId });
    broker.publish(owner, info.id);
    expect(await signIn()).toContain(
      `<img class="sign-in-logo" src="${logo.url}" alt="Fixture &amp; Co" />`,
    );
  });

  it("shows dates in the site's time zone and style", async () => {
    const { app, broker } = await site();
    const info = broker.find(owner, "branding", { limit: 1 })[0] as { id: string };
    const set = (data: Record<string, unknown>) => {
      const now = broker.get(owner, info.id);
      broker.updateDraft(owner, info.id, data, { baseVersionId: now.versionId });
      broker.publish(owner, info.id);
    };
    const late = broker.createDraft(owner, "posts", {
      title: "Late",
      slug: "late",
      publishedAt: "2024-03-05T02:00:00.000Z",
    });
    broker.publish(owner, late.id);
    const page = async () => (await app.request("http://localhost/blog/late")).text();
    expect(await page()).toContain(">March 5, 2024<");
    set({ timezone: "America/Chicago" });
    expect(await page()).toContain(">March 4, 2024<");
    set({ dateStyle: "31 Dec 2026" });
    expect(await page()).toContain(">4 Mar 2024<");
    expect(() => set({ timezone: "Central" })).toThrow(/time zone/);
  });

  it("uses the owner's own titles, icon and share picture, and keeps hidden pages out", async () => {
    const { app, broker } = await site();
    const text = async (path: string) => (await app.request(`http://localhost${path}`)).text();
    const post = broker.bySlug(owner, "posts", "grace") as { id: string; versionId: string };
    broker.updateDraft(
      owner,
      post.id,
      { searchTitle: "What is <grace>?", searchDescription: "Short answer.", hideFromSearch: true },
      { baseVersionId: post.versionId },
    );
    broker.publish(owner, post.id);
    const page = await text("/blog/grace");
    expect(page).toContain("<title>What is &lt;grace&gt;?</title>");
    expect(page.match(/<title/g)).toHaveLength(1);
    expect(page).toContain('content="Short answer."');
    expect(page).toContain('<meta name="robots" content="noindex">');
    expect(await text("/sitemap.xml")).not.toContain("/blog/grace");
    expect(await text("/")).not.toContain("noindex");

    const info = broker.find(owner, "branding", { limit: 1 })[0] as {
      id: string;
      versionId: string;
    };
    const picture = broker.images.create(owner, {
      filename: "icon.png",
      bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4]),
    });
    broker.updateDraft(
      owner,
      info.id,
      { icon: picture.id, shareImage: picture.id, homeTitle: "Home & more", hideFromSearch: true },
      { baseVersionId: info.versionId },
    );
    broker.publish(owner, info.id);
    const asked = await app.request("http://localhost/favicon.ico");
    expect([asked.status, asked.headers.get("location")]).toEqual([302, picture.url]);
    const home = await text("/");
    expect(home).toContain("<title>Home &amp; more</title>");
    expect(home).toContain(`<link rel="icon" href="${picture.url}">`);
    expect(home).toContain(`<meta property="og:image" content="http://localhost${picture.url}">`);
    expect(home).toContain('<meta name="robots" content="noindex">');
    expect(await text("/sitemap.xml")).not.toContain("<loc>");
    // Search engines have to be able to open a page to see that it asks not to be listed.
    expect(await text("/robots.txt")).toContain("Allow: /");
  });

  it("shows a chosen page first, and lists posts where their addresses start", async () => {
    const { app, broker } = await site();
    const get = (path: string) => app.request(`http://localhost${path}`);
    expect((await get("/blog")).status).toBe(404);
    const page = broker.createDraft(owner, "pages", { title: "Welcome in", slug: "welcome" });
    const info = broker.find(owner, "branding", { limit: 1 })[0] as {
      id: string;
      versionId: string;
    };
    broker.updateDraft(owner, info.id, { homePage: page.id }, { baseVersionId: info.versionId });
    broker.publish(owner, info.id);
    // Until that page is live, the theme's home page stays.
    expect(await (await get("/")).text()).toContain("/blog/grace");
    broker.publish(owner, page.id);
    const home = await (await get("/")).text();
    expect(home).toContain("Welcome in</h1>");
    expect(home).toContain('<link rel="canonical" href="http://localhost/">');
    expect((await get("/welcome")).headers.get("location")).toBe("/");
    expect(await (await get("/blog")).text()).toContain("/blog/grace");
    const map = await (await get("/sitemap.xml")).text();
    expect(map).toContain("<loc>http://localhost/blog</loc>");
    expect(map).not.toContain("/welcome");
    // Anything else the owner puts at that address wins.
    broker.publish(owner, broker.createDraft(owner, "pages", { title: "Mine", slug: "blog" }).id);
    expect(await (await get("/blog")).text()).toContain("Mine</h1>");
    broker.unpublish(owner, page.id);
    expect((await get("/")).status).toBe(200);
  });

  it("serves a sitemap, an RSS feed and robots.txt, without drafts", async () => {
    const { app } = await site();
    // No icon was chosen, so browsers get ContentFlurry's.
    const icon = await app.request("http://localhost/favicon.ico");
    expect([icon.status, icon.headers.get("content-type")]).toEqual([200, "image/svg+xml"]);
    const map = await (await app.request("http://localhost/sitemap.xml")).text();
    expect(map).toContain("<loc>http://localhost/blog/grace</loc>");
    expect(map).not.toContain("secret");
    const feed = await app.request("http://localhost/feed.xml");
    expect(feed.headers.get("content-type")).toContain("application/rss+xml");
    const xml = await feed.text();
    expect(xml).toContain("<title>Fixture &amp; Co</title>");
    expect(xml).toContain("<link>http://localhost/blog/grace</link>");
    expect(xml).not.toContain("Secret draft");
    expect((await app.request("http://localhost/feed/")).headers.get("location")).toBe("/feed.xml");
    expect(await (await app.request("http://localhost/robots.txt")).text()).toContain(
      "Sitemap: http://localhost/sitemap.xml",
    );
  });

  it("has a feed for each category, which its page points to", async () => {
    const { app, broker } = await site();
    const get = (path: string) => app.request(`http://localhost${path}`);
    const category = broker.createDraft(owner, "categories", {
      name: "Soup & bread",
      slug: "soup",
    });
    broker.publish(owner, category.id);
    const post = { title: "Leek soup", slug: "leek", categories: [category.id] };
    broker.publish(owner, broker.createDraft(owner, "posts", post).id);
    const draft = { title: "Not yet", slug: "not-yet", categories: [category.id] };
    broker.createDraft(owner, "posts", draft);
    const page = await (await get("/category/soup")).text();
    const feeds = [...page.matchAll(/rss\+xml" title="([^"]+)" href="([^"]+)"/g)];
    expect(feeds.map((m) => [m[1], m[2]])).toEqual([
      ["Soup &amp; bread · Fixture &amp; Co", "/category/soup/feed.xml"],
      ["Fixture &amp; Co", "/feed.xml"],
    ]);
    const xml = await (await get("/category/soup/feed.xml")).text();
    expect(xml).toContain("<title>Leek soup</title>");
    expect(xml).toContain('href="http://localhost/category/soup/feed.xml" rel="self"');
    expect(xml).not.toMatch(/Grace|Not yet/);
    // Where WordPress had it, also after the category moved.
    broker.redirects.save(owner, "/old-category/soup/", "/category/soup");
    for (const old of ["/category/soup/feed/", "/category/soup/feed", "/old-category/soup/feed/"])
      expect((await get(old)).headers.get("location"), old).toBe("/category/soup/feed.xml");
    for (const none of ["/blog/leek/feed.xml", "/nothing/feed/", "/%E0%A4%A/feed.xml"])
      expect((await get(none)).status, none).toBe(404);
  });

  it("tells AI tools what's on the site in llms.txt, unless it's hidden from searching", async () => {
    const { app, broker } = await site();
    const read = () => app.request("http://localhost/llms.txt");
    const page = { title: "About [us]\n## Not a heading", slug: "about" };
    broker.publish(owner, broker.createDraft(owner, "pages", page).id);
    const quiet = { title: "Quiet", slug: "quiet", hideFromSearch: true };
    broker.publish(owner, broker.createDraft(owner, "pages", quiet).id);
    expect(await (await read()).text()).toBe(`# Fixture & Co

> Notes

## Pages

- [About \\[us\\] ## Not a heading](http://localhost/about)

## Posts

- [Grace <today>](http://localhost/blog/grace): A short note on grace.
`);
    const info = broker.find(owner, "branding", { limit: 1 })[0];
    broker.updateDraft(
      owner,
      info?.id ?? "",
      { hideFromSearch: true },
      { baseVersionId: info?.versionId ?? "" },
    );
    broker.publish(owner, info?.id ?? "");
    expect((await read()).status).toBe(404);
  });

  it("uses the configured address, and reaches old addresses with or without the slash", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-public-site-"));
    writeFileSync(
      join(dir, "contentflurry.config.ts"),
      `export default { site: { url: "https://example.org/" }, theme: "@contentflurry/theme-starter" };\n`,
    );
    const { app, broker } = await site(dir);
    expect(await (await app.request("http://localhost/blog/grace")).text()).toContain(
      'href="https://example.org/blog/grace"',
    );
    broker.redirects.save(owner, "/2020/01/grace/", "/blog/grace");
    expect((await app.request("http://localhost/2020/01/grace/")).headers.get("location")).toBe(
      "/blog/grace",
    );
    expect((await app.request("http://localhost/2020/01/grace")).headers.get("location")).toBe(
      "/blog/grace",
    );
  });

  it("serves a search page that isn't cached or indexed, and sends WordPress search links to it", async () => {
    const { app } = await site();
    const res = await app.request("http://localhost/search?q=gra");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const html = await res.text();
    expect(html).toContain('href="/blog/grace"');
    expect(html).toContain("<mark>");
    expect(html).not.toContain("Secret draft");
    expect(html).not.toMatch(/[\uE000\uE001]/);
    const escaped = await (
      await app.request(`http://localhost/search?q=${encodeURIComponent("<script>")}`)
    ).text();
    expect(escaped).not.toContain("<script>");
    const old = await app.request("http://localhost/?s=grace%20note");
    expect(old.status).toBe(301);
    expect(old.headers.get("location")).toBe("/search?q=grace%20note");
  });

  it("shows more results on the same page, and says when they're only close", async () => {
    const { app, broker } = await site();
    for (let i = 1; i <= 25; i++) {
      const d = broker.createDraft(owner, "posts", {
        title: `Garden ${i}`,
        slug: `garden-${i}`,
      });
      broker.publish(owner, d.id);
    }
    const page = async (path: string) => (await app.request(`http://localhost${path}`)).text();
    const links = (html: string) => new Set(html.match(/\/blog\/garden-\d+/g)).size;
    const first = await page("/search?q=garden");
    expect(links(first)).toBe(20);
    expect(first).toContain("/search?q=garden&amp;show=40#result-21");
    const all = await page("/search?q=garden&show=40");
    expect(links(all)).toBe(25);
    expect(all).toContain('id="result-21"');
    expect(all).not.toContain("show=60");
    // Anything odd in the address shows the usual number.
    for (const odd of ["-5", "1e9x", "NaN"])
      expect(links(await page(`/search?q=garden&show=${odd}`)), odd).toBe(20);
    expect(first).not.toContain("closest");
    expect(await page("/search?q=gardne")).toContain("closest");
  });
});
