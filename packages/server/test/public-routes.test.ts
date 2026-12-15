import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const owner = { id: "user:owner", kind: "user", name: "Owner", role: "owner" } as const;

async function site(dir = fixture) {
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-public-")) });
  const s = await createSite(dir, env, createLogger({ sink: () => {} }));
  const info = s.broker.createDraft(owner, "site", { title: "Fixture & Co", tagline: "Notes" });
  s.broker.publish(owner, info.id);
  const post = s.broker.createDraft(owner, "post", {
    title: "Grace <today>",
    slug: "grace",
    excerpt: "A short note on grace.",
    publishedAt: "2026-12-01T10:00:00.000Z",
  });
  s.broker.publish(owner, post.id);
  s.broker.createDraft(owner, "post", { title: "Secret draft", slug: "secret" });
  return s;
}

describe("public-site basics", () => {
  it("draws an HTML block cleaned, and never what a document says is clean", async () => {
    const { app, broker } = await site();
    const doc = broker.createDraft(owner, "post", {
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
    expect(broker.search(owner, "one").map((r) => r.doc.id)).toContain(doc.id);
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
    expect(renderer.feedItems().map((i) => i.title)).toEqual(["Grace <today>"]);
  });

  it("serves a sitemap, an RSS feed and robots.txt, without drafts", async () => {
    const { app } = await site();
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
    broker.setRedirect(owner, "/2020/01/grace/", "/blog/grace");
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
      const d = broker.createDraft(owner, "post", {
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
