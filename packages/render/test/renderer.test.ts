import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Broker,
  markdownToDoc,
  openDatabase,
  type Principal,
  playScript,
} from "@contentflurry/core";
import { f } from "@contentflurry/schema";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { compileTheme, type LoadedTheme, loadTheme, Renderer } from "../src/index.ts";

const owner: Principal = { id: "u-owner", kind: "user", name: "Owner", roles: ["owner"] };
const starter = fileURLToPath(new URL("../../../themes/starter", import.meta.url));
const para = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const clock = () => new Date("2026-12-14T00:00:00.000Z");

let theme: LoadedTheme;
let broker: Broker;
let renderer: Renderer;

beforeAll(() => {
  theme = loadTheme(starter);
});

beforeEach(() => {
  broker = new Broker({ db: openDatabase(":memory:"), clock });
  renderer = new Renderer({ broker, theme, clock });
  const site = broker.createDraft(owner, "branding", { title: "Test Site", tagline: "Words" });
  broker.publish(owner, site.id);
});

function publish(type: string, data: Record<string, unknown>) {
  const d = broker.createDraft(owner, type, data);
  return broker.publish(owner, d.id);
}

describe("Renderer with the starter theme", () => {
  it("shows what another process published, such as an import in a terminal", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "cf-render-")), "site.db");
    const here = new Broker({ db: openDatabase(file), clock });
    const there = new Broker({ db: openDatabase(file), clock });
    const server = new Renderer({ broker: here, theme, clock });
    expect((await server.render("/")).html).not.toContain("Elsewhere");
    const site = there.createDraft(owner, "branding", { title: "Elsewhere" });
    there.publish(owner, site.id);
    expect((await server.render("/")).html).toContain("Elsewhere");
  });

  it("renders the home page with published posts only", async () => {
    publish("posts", {
      title: "First post",
      slug: "first",
      body: para("Hello"),
      publishedAt: "2026-03-04T00:00:00.000Z",
    });
    broker.createDraft(owner, "posts", { title: "Secret draft", slug: "secret" });
    const r = await renderer.render("/");
    expect(r.status).toBe(200);
    expect(r.html).toContain("<title>Test Site</title>");
    expect(r.html).toContain('href="/blog/first"');
    expect(r.html).toContain("March 4, 2026");
    expect(r.html).not.toContain("Secret draft");
  });

  it("renders an article and a page, with the page in the menu", async () => {
    const cat = publish("categories", { name: "Faith", slug: "faith" });
    publish("posts", {
      title: "On grace",
      slug: "on-grace",
      body: para("Body text"),
      categories: [cat.id],
    });
    publish("pages", { title: "About", slug: "about", body: para("About text") });
    const post = await renderer.render("/blog/on-grace");
    expect(post.html).toContain("<h1>On grace</h1>");
    expect(post.html).toContain("<p>Body text</p>");
    expect(post.html).toContain('<a href="/category/faith">Faith</a>');
    expect(post.html).toContain('<a href="/about">About</a>');
    expect((await renderer.render("/category/faith")).html).toContain("On grace");
  });

  it("shows a type made in the admin like a post, and lists them all", async () => {
    expect((await renderer.render("/books")).status).toBe(404);
    broker.kinds.create(owner, "Book");
    expect((await renderer.render("/books")).status).toBe(404);
    publish("books", {
      title: "Emma",
      slug: "emma",
      body: para("Handsome, clever"),
      excerpt: "Wit",
    });
    const book = await renderer.render("/books/emma");
    expect(book.html).toContain("<h1>Emma</h1>");
    expect(book.html).toContain("min read");
    const list = await renderer.render("/books");
    expect(list.status).toBe(200);
    expect(list.html).toContain("<h1>Books</h1>");
    expect(list.html).toContain('<a href="/books/emma">Emma</a>');
    expect(list.html).toContain("<title>Books · ");
    expect(list.tags).toContain("type:books");
    expect(renderer.feeds.sitemap().map((e) => e.url)).toContain("/books");
    // A page of the owner's own goes first.
    publish("pages", { title: "Our library", slug: "books" });
    expect((await renderer.render("/books")).html).toContain("<h1>Our library</h1>");
  });

  it("lists what links to one of a type made in the admin, with what's written about it", async () => {
    broker.kinds.create(owner, "Genre");
    const field = broker.fields.create(
      owner,
      "posts",
      f.reference("genres", { label: "Genres", many: true }),
    );
    const crime = publish("genres", {
      title: "Crime",
      slug: "crime",
      excerpt: "Who did it?",
      body: para("All about crime"),
    });
    publish("posts", { title: "A body", slug: "a-body", [field]: [crime.id] });
    publish("posts", { title: "A picnic", slug: "a-picnic" });
    const page = await renderer.render("/genres/crime");
    for (const text of ["<h1>Crime</h1>", "Who did it?", "All about crime", "A body"])
      expect(page.html).toContain(text);
    expect(page.html).not.toContain("A picnic");
    expect(page.tags).toContain("type:posts");
    expect((await renderer.render("/genres")).html).toContain("Crime");
  });

  it("lists a tag's posts, and keeps older posts behind Show more", async () => {
    const tag = publish("tags", { name: "Soil", slug: "soil" });
    for (let i = 1; i <= 12; i++)
      publish("posts", {
        title: `Post ${i}.`,
        slug: `post-${i}`,
        publishedAt: `2026-01-${String(i).padStart(2, "0")}T00:00:00.000Z`,
        ...(i === 3 ? { tags: [tag.id] } : {}),
      });
    const listed = (await renderer.render("/tag/soil")).html;
    expect(listed).toContain("Post 3.");
    expect(listed).not.toContain("Post 4.");
    const home = (await renderer.render("/")).html ?? "";
    expect(home).toContain("Post 3.");
    expect(home).not.toContain("Post 2.");
    expect(home).toContain('data-more="posts" href="/?more=posts-2#posts-11"');
    const more = (await renderer.render("/?more=posts-2")).html ?? "";
    expect(more).toContain('<article class="card" id="posts-11">');
    expect(more).toContain("Post 1.");
    expect(more).not.toContain("data-more");
    expect((await renderer.render("/blog/post-3")).html).toContain('<a href="/tag/soil">Soil</a>');
  });

  it("renders footnotes, tables and video embeds from Markdown", async () => {
    publish("posts", {
      title: "Notes",
      slug: "notes",
      body: markdownToDoc(
        "Grace[^a] and again[^a], then[^b].\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n<https://www.youtube.com/watch?v=kJ6QruGbbwc>\n\n[^b]: Second.\n[^a]: First.",
      ),
    });
    const html = (await renderer.render("/blog/notes")).html ?? "";
    // Numbered in the order the notes are listed; only the first reference carries the id.
    expect(html).toContain('<sup class="footnote-ref" id="fnref-a"><a href="#fn-a">1</a></sup>');
    expect(html.match(/id="fnref-a"/g)?.length).toBe(1);
    expect(html).toContain('<li id="fn-a">');
    expect(html).toContain("<th><p>A</p></th>");
    // Only loaded once someone presses play, so it starts then.
    expect(html).toContain(
      '<a href="https://www.youtube.com/watch?v=kJ6QruGbbwc" data-play="https://www.youtube-nocookie.com/embed/kJ6QruGbbwc?autoplay=1" data-title="Video">',
    );
    expect(html).toContain("Plays from YouTube");
    expect(html).not.toContain("<iframe");
    expect(html).toContain(`<script>${playScript}</script>`);
  });

  it("keeps pages for members apart, and never keeps one made private while it was being drawn", async () => {
    const id = publish("posts", { title: "Plans", slug: "plans" }).id;
    const drawing = renderer.render("/blog/plans");
    broker.sharing.setAudience(owner, id, "members");
    await drawing;
    const guest = await renderer.render("/blog/plans");
    expect(guest).toMatchObject({ status: 404, private: true });
    const member = await renderer.render("/blog/plans", undefined, true);
    expect(member).toMatchObject({ status: 200 });
    // With the cache off, both get the same.
    const fresh = new Renderer({ broker, theme, clock, cache: false });
    expect((await fresh.render("/blog/plans")).html).toBe(guest.html);
    expect((await fresh.render("/blog/plans", undefined, true)).html).toBe(member.html);
    expect((await renderer.render("/", undefined, true)).html).toContain("Plans");
    expect((await renderer.render("/")).html).not.toContain("Plans");
    expect(renderer.feeds.sitemap().map((e) => e.url)).not.toContain("/blog/plans");
    expect(renderer.feeds.latest()).toEqual([]);
  });

  it("tells a theme when what a post says last changed", async () => {
    const own = compileTheme({
      "index.tsx": `import { defineTheme } from "@contentflurry/theme-sdk";
const Home = async ({ content }) => <ul>{(await content.posts.find()).map((p) => <li>{p.title} {p.editedAt}</li>)}</ul>;
export default defineTheme({ Document: (p) => <main>{p.children}</main>, layouts: { home: Home, notFound: Home } });`,
    });
    publish("posts", { title: "Soup", slug: "soup" });
    const r = new Renderer({ broker, theme: own, clock });
    expect((await r.render("/")).html).toContain("Soup 2026-12-14T00:00:00.000Z");
  });

  it("lets a theme show how often something was chosen, and draws those pages again", async () => {
    const own = compileTheme({
      "index.tsx": `import { defineTheme } from "@contentflurry/theme-sdk";
const Home = async ({ content, insights, path }) => {
  if (!path) return <p>No page: {String(path)}</p>;
  const posts = await content.posts.find({ with: { insights: true }, sort: { "insights.shop:thumbs": -1 } });
  return <ul>{posts.map((p) => <li>{p.title}: {JSON.stringify(p.insights)}</li>)}
    <li>Same: {String(JSON.stringify(await insights.get(posts[0].id)) === JSON.stringify(posts[0].insights))}</li>
    <li>Off: {posts[0].insights["shop:thumbs"]} {(await insights.get(posts[0].id))["other:hearts"]}</li>
    <li>Hidden: {JSON.stringify(await insights.get("draft-id"))}</li></ul>;
};
export default defineTheme({ Document: (p) => <main>{p.children}</main>, layouts: { home: Home, notFound: Home } });`,
    });
    const post = publish("posts", { title: "Soup", slug: "soup" });
    const r = new Renderer({ broker, theme: own, clock });
    const shown = async () => (await r.render("/")).html?.replaceAll("&quot;", '"');
    expect((await r.render("/nowhere")).html).toContain("No page: null");
    broker.insights.rank();
    const zero = '"views":0,"visits":0,"reads":0,"likes":0';
    // No plugin counts anything.
    expect(await shown()).toContain(`Soup: {${zero}}`);
    expect(await shown()).toContain("Off: 0 0");
    broker.insights.counted = () => [
      {
        plugin: "shop",
        events: {
          thumbs: { label: "Thumbs", likes: true, onePer: ["browser"] },
          why: { label: "Why", choices: ["good"], likes: ["good"], onePer: ["browser"] },
          shares: { label: "Shares" },
        },
      },
    ];
    broker.insights.rank();
    const start = `Soup: {${zero},"shop:thumbs":0,"shop:why":{},"shop:shares":0}`;
    const html = await shown();
    expect(html).toContain(start);
    expect(html).toContain("Same: true");
    expect(html).toContain(`Hidden: {${zero},"shop:thumbs":0`);
    const shop: Principal = { id: "plugin:shop", kind: "plugin", name: "shop" };
    const said = { documentId: post.id, choice: "", value: 1, details: {} };
    broker.insights.record(shop, "thumbs", said, { browser: "one" });
    broker.insights.record(shop, "why", { ...said, choice: "good" }, { browser: "two" });
    broker.insights.record(shop, "shares", { ...said, value: 3 });
    expect(await shown()).toContain(start);
    broker.insights.rank();
    expect(await shown()).toContain(
      '"likes":2,"shop:thumbs":1,"shop:why":{"good":1},"shop:shares":3}',
    );
  });

  it("has lists that grow on their own, in a view of the theme's", async () => {
    for (const n of [1, 2, 3, 4, 5]) publish("posts", { title: `P${n}`, slug: `p-${n}` });
    const own = compileTheme({
      "index.tsx": `import { defineTheme, ShowMore } from "@contentflurry/theme-sdk";
const Home = ({ content, view }) => <>
  <p>View: {view || "none"}</p>
  <ShowMore name="new" step={2} as="ul" items={(limit) => content.posts.find({ limit })}>
    {(p, id) => <li id={id}>{p.title}</li>}
  </ShowMore>
  <ShowMore name="letters" step={1} label="More letters" items={["a", "b", "c"]}>{(x) => <i>{x}</i>}</ShowMore>
</>;
export default defineTheme({ Document: (p) => <main>{p.children}</main>, layouts: { home: Home, notFound: Home } });`,
    });
    const r = new Renderer({ broker, theme: own, clock });
    const html = async (address: string) => (await r.render(address)).html ?? "";
    const items = (text: string) => [text.match(/<li/g)?.length, text.match(/<i>/g)?.length];

    const first = await html("/");
    expect(items(first)).toEqual([2, 1]);
    expect(first).toContain("View: none");
    const both = await html("/?more=new-2.letters-2&view=old&utm_source=x");
    expect(items(both)).toEqual([4, 2]);
    expect(both).toContain("View: old");
    // Each button keeps the view and how far the other list is.
    expect(both).toContain('href="/?view=old&amp;more=letters-2.new-3#new-5"');
    expect(both).toContain('href="/?view=old&amp;more=letters-3.new-2#letters-3"');
    const end = await html("/?more=new-999.letters-99");
    expect(items(end)).toEqual([5, 3]);
    expect(end).not.toContain("data-more");

    // Nonsense is the plain page, and the same view is kept once however it's written.
    for (const odd of [
      "?",
      "?more=",
      "?more=new",
      "?more=new--3",
      "?more=new-0",
      "?view=<b>",
      "?x=1",
    ])
      expect(await html(`/${odd}`), odd).toBe(first);
    expect(await r.render("/?view=old&more=letters-2.new-2")).toBe(
      await r.render("/?more=new-2.letters-2&view=old"),
    );
    const real = await r.render("/");
    for (let i = 0; i < 250; i++) await r.render(`/?view=v${i}`);
    expect(await r.render("/")).toBe(real);

    // As plain files there's nothing to ask, so all of it is there.
    const files = new Renderer({ broker, theme: own, clock, staticSite: true });
    const page = (await files.render("/")).html ?? "";
    expect(items(page)).toEqual([5, 3]);
    expect(page.match(/<details class="more">/g)).toHaveLength(4);
    expect(page).not.toContain("data-more");
  });

  it("keeps only so many pages, and made-up addresses never push out real ones", async () => {
    publish("pages", { title: "About", slug: "about" });
    const kept = new Renderer({ broker, theme, clock });
    await kept.render("/about");
    const about = await kept.render("/about");
    for (let i = 0; i < 250; i++) await kept.render(`/nothing-${i}`);
    // The same object, so it wasn't drawn again.
    expect(await kept.render("/about")).toBe(about);
    const last = await kept.render("/nothing-249");
    expect(await kept.render("/nothing-249")).toBe(last);
    const small = new Renderer({ broker, theme, clock, cacheBytes: 1 });
    await small.render("/about");
    const before = await small.render("/about");
    expect(await small.render("/about")).toBe(before);
    await small.render("/");
    expect(await small.render("/about")).not.toBe(before);
  });

  it("lets themes look up images from media fields", async () => {
    const withMedia = new Broker({
      db: openDatabase(":memory:"),
      clock,
      mediaDir: mkdtempSync(join(tmpdir(), "cf-render-media-")),
    });
    const r = new Renderer({ broker: withMedia, theme, clock });
    const m = withMedia.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]),
      filename: "cover.jpg",
      alt: "Sunrise",
      width: 800,
      height: 600,
    });
    const d = withMedia.createDraft(owner, "posts", { title: "Pic", slug: "pic", cover: m.id });
    withMedia.publish(owner, d.id);
    const html = (await r.render("/blog/pic")).html ?? "";
    expect(html).toContain(
      `<img class="cover" src="${m.url}" alt="Sunrise" width="800" height="600"/>`,
    );
    withMedia.images.update(owner, m.id, { alt: "Dawn" });
    expect((await r.render("/blog/pic")).html).toContain('alt="Dawn"');
    // Any design that crops it keeps the part its owner chose in view.
    withMedia.images.update(owner, m.id, { focus: { x: 70, y: 20 } });
    expect((await r.render("/blog/pic")).html).toContain(
      `<img data-cf-x="70" data-cf-y="20" class="cover" src="${m.url}"`,
    );
    expect(r.theme.css).toContain('[data-cf-x="70"]) { --cf-x: 70%; }');
  });

  it("keeps what a theme put inside a slot, unless a plugin takes its place", async () => {
    const own = {
      ...theme,
      modules: Object.fromEntries(
        Object.entries(theme.modules).map(([name, code]) => [
          name,
          code.replace('name: "article.end"', `$&, children: "The theme's own $$& list"`),
        ]),
      ),
    };
    publish("posts", { title: "A", slug: "a" });
    const about: unknown[] = [];
    let filled = "";
    let instead = false;
    const page = async (staticSite = false) => {
      const slots = async (name: string, path: string | null, on: unknown) => {
        if (name === "article.end") about.push([path, on]);
        return { html: name === "article.end" ? filled : "", tags: [], instead };
      };
      const r = new Renderer({ broker, theme: own, clock, slots, staticSite });
      return (await r.render("/blog/a")).html ?? "";
    };
    expect(await page()).toContain("own $&amp; list");
    expect(await page(true)).toContain("own $&amp; list");
    filled = "<p>From a plugin</p>";
    expect(await page()).toMatch(/own \$&amp; list.*From a plugin/);
    instead = true;
    const html = await page();
    expect(html).toContain("<p>From a plugin</p>");
    expect(html).not.toContain("own $");
    expect(html).not.toContain("cf-slot");
    expect(about[0]).toEqual(["/blog/a", { id: expect.any(String), type: "posts" }]);
  });

  it("sends a trailing slash to the address without one", async () => {
    publish("pages", { title: "About", slug: "about" });
    expect(await renderer.render("/about/")).toMatchObject({ status: 301, location: "/about" });
    expect((await renderer.render("/nothing/")).status).toBe(404);
  });

  it("returns 404 and redirects", async () => {
    const p = publish("posts", { title: "Old", slug: "old" });
    const d = broker.updateDraft(owner, p.id, { slug: "new" }, { baseVersionId: p.versionId });
    broker.publish(owner, d.id);
    expect(await renderer.render("/blog/old")).toMatchObject({
      status: 301,
      location: "/blog/new",
    });
    expect((await renderer.render("/nope")).status).toBe(404);
  });

  it("purges cached pages when content they used changes", async () => {
    const p = publish("posts", { title: "Version one", slug: "v" });
    expect((await renderer.render("/")).html).toContain("Version one");
    const d = broker.updateDraft(
      owner,
      p.id,
      { title: "Version two" },
      { baseVersionId: p.versionId },
    );
    // Saving a draft doesn't change the live site.
    expect((await renderer.render("/")).html).toContain("Version one");
    broker.publish(owner, d.id);
    expect((await renderer.render("/")).html).toContain("Version two");
  });

  it("keeps an article's page when something else is published, but not a page that wasn't there", async () => {
    publish("posts", { title: "First", slug: "a" });
    await renderer.render("/blog/a");
    expect((await renderer.render("/blog/b")).status).toBe(404);
    const drawn: string[] = [];
    const resolve = broker.paths.resolve.bind(broker.paths);
    broker.paths.resolve = ((...args: Parameters<typeof resolve>) => {
      drawn.push(args[1]);
      return resolve(...args);
    }) as typeof resolve;
    publish("posts", { title: "Second", slug: "b" });
    expect((await renderer.render("/blog/a")).status).toBe(200);
    expect((await renderer.render("/blog/b")).status).toBe(200);
    expect(drawn).toEqual(["/blog/b"]);
    // A redirect can change what any address shows.
    broker.redirects.save(owner, "/blog/a", "/blog/b");
    await renderer.render("/blog/a");
    expect(drawn).toContain("/blog/a");
  });

  it("cache off equals cache on over random edits (invariant 6)", async () => {
    const uncached = new Renderer({ broker, theme, clock, cache: false });
    const paths = ["/", "/about", "/blog/a", "/blog/b", "/category/c", "/nope"];
    const ids: string[] = [];
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const cat = publish("categories", { name: "C", slug: "c" });
    for (let step = 0; step < 60; step++) {
      const action = rand(4);
      if (action === 0 || ids.length === 0) {
        const slug = ["a", "b", "about"][rand(3)] as string;
        const type = slug === "about" ? "pages" : "posts";
        try {
          ids.push(
            publish(type, {
              title: `T${step}`,
              slug,
              categories: type === "posts" ? [cat.id] : undefined,
            }).id,
          );
        } catch {
          // Slug taken: fine, the random walk moves on.
        }
      } else {
        const id = ids[rand(ids.length)] as string;
        try {
          const head = broker.get(owner, id, { drafts: true });
          if (action === 1) {
            broker.updateDraft(owner, id, { title: `T${step}` }, { baseVersionId: head.versionId });
            broker.publish(owner, id);
          } else if (action === 2) broker.unpublish(owner, id);
          else broker.publish(owner, id);
        } catch {
          // Nothing to publish, or already gone.
        }
      }
      for (const path of paths) {
        const [a, b] = [await renderer.render(path), await uncached.render(path)];
        expect({ path, step, status: a.status, html: a.html, location: a.location }).toEqual({
          path,
          step,
          status: b.status,
          html: b.html,
          location: b.location,
        });
      }
    }
  }, 60000);

  it("previews a draft without changing the live page or the cache", async () => {
    const live = publish("posts", { title: "Live title", slug: "p" });
    await renderer.render("/blog/p");
    const d = broker.updateDraft(
      owner,
      live.id,
      { title: "Draft title" },
      { baseVersionId: live.versionId },
    );
    expect((await renderer.renderPreview(d.id)).html).toContain("<h1>Draft title</h1>");
    expect((await renderer.render("/blog/p")).html).toContain("<h1>Live title</h1>");
    const neverPublished = broker.createDraft(owner, "pages", { title: "Brand new", slug: "new" });
    expect((await renderer.renderPreview(neverPublished.id)).html).toContain("<h1>Brand new</h1>");
  });

  it("previews a document without a page of its own on the home page, using the draft", async () => {
    const siteDoc = publish("branding", { title: "Live name" });
    const menu = publish("pages", { title: "Menu page", slug: "menu-page" });
    const d = broker.updateDraft(
      owner,
      menu.id,
      { title: "Draft menu page" },
      { baseVersionId: menu.versionId },
    );
    // A page shows on the home page's navigation; its draft title shows there in its preview.
    expect((await renderer.renderPreview(d.id)).html).toContain("Draft menu page");
    const s = broker.updateDraft(
      owner,
      siteDoc.id,
      { title: "Draft name" },
      { baseVersionId: siteDoc.versionId },
    );
    const shown = (await renderer.renderPreview(s.id)).html ?? "";
    expect(shown).toContain("Draft name");
    expect(shown).not.toContain("not found");
    expect((await renderer.render("/")).html).not.toContain("Draft name");
  });

  it("serves a core error page when the theme crashes", async () => {
    const broken: LoadedTheme = {
      ...theme,
      modules: {
        ...theme.modules,
        "theme:index.tsx": "export default { layouts: { home() { throw new Error('boom') } } };",
      },
    };
    const r = await new Renderer({ broker, theme: broken, clock }).render("/");
    expect(r.status).toBe(500);
    expect(r.html).toContain("This page could not be shown");
  });
});

describe("interactive parts", () => {
  const sources = (part = "savings") => ({
    "index.tsx": `import { defineTheme, Interactive } from "@contentflurry/theme-sdk";
export default defineTheme({
  Document: ({ children }) => <html><head></head><body>{children}</body></html>,
  layouts: {
    home: () => <Interactive part="${part}" title="Savings" props={{ rate: 4, note: '"<b>' }}><p>Ask us</p></Interactive>,
    notFound: () => <p>Nothing here</p>,
  },
});`,
    "interactive/savings.tsx": `import { useState } from "preact/hooks";
import { times } from "../lib/times.ts";
export default function Savings({ rate }) {
  const [n, set] = useState(1);
  return <button onClick={() => set(n + 1)}>{times(n, rate)} {"</script>"}</button>;
}`,
    "lib/times.ts": "export const times = (a: number, b: number) => a * b;",
    "lib/secret.ts": 'export const unused = "not for the browser";',
    "styles.css": "button{color:red}",
  });
  const draw = (files: Record<string, string>) =>
    new Renderer({ broker, theme: compileTheme(files), clock });

  it("go in a frame cut off from the page, and only pages that have one carry a script", async () => {
    const r = draw(sources());
    const { html = "" } = await r.render("/");
    const frame = /<iframe.*?<\/iframe>/.exec(html)?.[0] ?? "";
    expect(frame).toContain('sandbox="allow-scripts allow-top-navigation-by-user-activation"');
    expect(frame).not.toContain("<b>");
    expect(html).toContain("<noscript><p>Ask us</p></noscript>");
    // Ours, and the home page's data for search engines, which runs nothing.
    expect(html.match(/<script(?! type="application\/ld\+json")/g)).toHaveLength(1);
    expect((await r.render("/nope")).html).not.toContain("<script");

    const name = /interactive\/(savings-[0-9a-f]{16}\.html)/.exec(frame)?.[1] ?? "";
    const file = r.theme.interactiveFile(name);
    const policy = file?.headers["Content-Security-Policy"];
    expect(policy).toMatch(
      /^sandbox allow-scripts allow-top-navigation-by-user-activation; default-src 'none'/,
    );
    expect(policy).not.toContain("allow-same-origin");
    // Only what the part uses, and text in it can't end the script early.
    expect(file?.body).toContain("times");
    expect(file?.body).not.toContain("not for the browser");
    expect(file?.body.match(/<\/script/g)).toHaveLength(1);
  });

  it("stay available for pages that were open when the theme changed", async () => {
    const r = draw(sources());
    const at = async () =>
      /interactive\/([\w-]+\.html)/.exec((await r.render("/")).html ?? "")?.[1] ?? "";
    const before = await at();
    r.useTheme(compileTheme({ ...sources(), "styles.css": "button{color:blue}" }));
    expect(await at()).not.toBe(before);
    expect(r.theme.interactiveFile(before)).toBeDefined();
  });

  it("say what's wrong when one is missing or imports what it can't", async () => {
    const result = await draw(sources()).renderWithTheme(compileTheme(sources("loans")), "/");
    expect(result.error).toContain("interactive/loans.tsx");
    expect(() =>
      compileTheme({
        ...sources(),
        "interactive/savings.tsx": 'import x from "react"; export default x;',
      }),
    ).toThrow(/"react" is not allowed/);
  });
});

describe("fresh parts", () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 11, 14, 0, 0, seconds));
  const sources = (
    component = "async ({ word, now, content }) => <b>{word} {now.slice(17, 19)} {await content.posts.find().count()}</b>",
  ) => ({
    "index.tsx": `import { defineTheme, Fresh } from "@contentflurry/theme-sdk";
export default defineTheme({
  Document: ({ now, children }) => <html><head></head><body data-drawn={now.slice(17, 19)}>{children}</body></html>,
  layouts: {
    home: () => <Fresh part="now" props={{ word: "it's \\"<i>" }} seconds={10}><p>Ask us</p></Fresh>,
    notFound: () => <p>Nothing here</p>,
  },
});`,
    "fresh/now.tsx": `export default ${component};`,
  });
  let now = 0;
  const draw = (files: Record<string, string>, more = {}) => {
    now = 0;
    return new Renderer({ broker, theme: compileTheme(files), clock: () => at(now), ...more });
  };
  const home = async (r: Renderer) => (await r.render("/")).html ?? "";

  it("are drawn again when they're old enough, and the page around them isn't", async () => {
    const r = draw(sources());
    expect(await home(r)).toContain('<body data-drawn="00"><b>it\'s &quot;&lt;i> 00 0</b></body>');
    now = 9;
    expect(await home(r)).toContain(" 00 0</b>");
    now = 10;
    const both = await Promise.all([home(r), home(r)]);
    for (const html of both)
      expect(html).toContain('<body data-drawn="00"><b>it\'s &quot;&lt;i> 10 0</b>');
  });

  it("say how long their page may be kept elsewhere", async () => {
    const r = draw(sources());
    const ask = async () => {
      const changes = r.kept.changes;
      return r.kept.mayKeep(await r.render("/"), changes, 3600);
    };
    expect(await ask()).toBe(10);
    now = 7;
    expect(await ask()).toBe(3);
    // Not at all when something changed while it was drawn, or it would be kept as it was before.
    const changes = r.kept.changes;
    const drawing = r.render("/");
    publish("posts", { title: "New", slug: "new" });
    expect(r.kept.mayKeep(await drawing, changes, 3600)).toBe(0);
    expect(await ask()).toBe(10);
  });

  it("show a change to the site at once, like the page does", async () => {
    const r = draw(sources());
    expect(await home(r)).toContain(" 00 0</b>");
    now = 1;
    publish("posts", { title: "New", slug: "new" });
    expect(await home(r)).toContain(" 01 1</b>");
  });

  it("give way to what the theme has for that when they fail, or in an exported site", async () => {
    const broken = sources('() => { throw new Error("no"); }');
    expect(await home(draw(broken))).toContain('<body data-drawn="00"><p>Ask us</p></body>');
    expect(await home(draw(sources(), { staticSite: true }))).toContain("<p>Ask us</p>");
    // Checking a theme before it's used says what's wrong instead.
    expect((await draw(sources()).renderWithTheme(compileTheme(broken), "/")).status).toBe(500);
    const { "fresh/now.tsx": _, ...without } = sources();
    const missing = await draw(sources()).renderWithTheme(compileTheme(without), "/");
    expect(missing.error).toContain("fresh/now.tsx");
  });
});

describe("linked items", () => {
  it("are read by the name of the field, and the page is drawn again when one changes", async () => {
    const theme = compileTheme({
      "index.tsx": `import { defineTheme } from "@contentflurry/theme-sdk";
export default defineTheme({
  Document: ({ children }) => <html><body>{children}</body></html>,
  layouts: {
    home: async ({ content }) => {
      const [soup] = await content.posts.find({ query: { categories: { slug: "dinner" } } });
      return <p>{soup && soup.title + ":" + (await soup.related("categories")).map((c) => c.name)}</p>;
    },
    notFound: () => <p>Nothing here</p>,
  },
});`,
    });
    const make = (type: string, data: Record<string, unknown>) =>
      broker.createDraft(owner, type, data).id;
    const dinner = make("categories", { name: "Dinner", slug: "dinner" });
    const soup = make("posts", {
      title: "Soup",
      slug: "soup",
      categories: [dinner, make("categories", { name: "Soon", slug: "soon" })],
    });
    broker.publish(owner, soup);
    const r = new Renderer({ broker, theme });
    const home = async () => /<p>(.*)<\/p>/.exec((await r.render("/")).html ?? "")?.[1];
    expect(await home()).toBe("");
    broker.publish(owner, dinner);
    expect(await home()).toBe("Soup:Dinner");
  });
});

describe("components that wait", () => {
  const draw = (files: Record<string, string>) =>
    new Renderer({ broker, theme: compileTheme(files), clock });
  const theme = (home: string, rest = "") => ({
    "index.tsx": `import { defineTheme } from "@contentflurry/theme-sdk";
let drawn = 0;
const Plain = ({ children }) => <i>{children}{++drawn}</i>;
${rest}
export default defineTheme({
  Document: async ({ title, doc, children }) => <html><head><title>{title}</title></head><body>{children}</body></html>,
  layouts: { home: ${home}, notFound: () => <p>Nothing here</p>, posts: async ({ doc }) => <p>{doc.title} by {(await doc.related("authors")).map((a) => a.name)}, {(await doc.related("categories")).map((c) => c.name)}, {(await doc.related("comments")).length}</p> },
  title: async ({ doc, branding }) => doc?.title ?? branding.title ?? "Home",
});`,
  });

  it("show what they found, however deep, and each runs once", async () => {
    publish("posts", { title: "Soup", slug: "soup" });
    const r = draw(
      theme(
        "({ content }) => <><Plain>a</Plain><Names content={content} deep={2}><Plain>b</Plain></Names></>",
        `const Names = async ({ content, deep, children }) => (
  <p>{(await content.posts.find()).map((p) => p.title)}{children}{deep ? <Names content={content} deep={deep - 1} /> : null}</p>
);`,
      ),
    );
    const { html = "" } = await r.render("/");
    expect(html).toContain("<title>Test Site</title>");
    expect(html).toContain("<body><i>a1</i><p>Soup<i>b2</i><p>Soup<p>Soup</p></p></p></body>");
  });

  it("show the page that says something went wrong when one fails", async () => {
    const r = draw(theme("() => <Bad />", 'const Bad = async () => { throw new Error("no"); };'));
    expect((await r.render("/")).status).toBe(500);
  });

  it("show the links of a draft in its preview", async () => {
    const dinner = publish("categories", { name: "Dinner", slug: "dinner" });
    const ada = broker.staff.create(owner, { name: "ada", publicName: "Ada", role: "editor" }).id;
    const data = { title: "Not yet", slug: "not-yet", categories: [dinner.id] };
    const draft = broker.createDraft(owner, "posts", data, { by: ada });
    const { html } = await draw(theme("() => <p>Home</p>")).renderPreview(draft.id);
    expect(html).toContain("<title>Not yet</title>");
    expect(html).toContain("Not yet by Ada, Dinner, 0</p>");
  });
});

describe("reading less", () => {
  const themeWith = (home: string) =>
    compileTheme({
      "index.tsx": `import { defineTheme } from "@contentflurry/theme-sdk";
export default defineTheme({
  Document: ({ children }) => <html><body>{children}</body></html>,
  layouts: { home: ${home}, notFound: () => <p>Nothing here</p> },
});`,
    });
  const inside = async (r: Renderer) => /<p>(.*)<\/p>/.exec((await r.render("/")).html ?? "")?.[1];

  it("gives only the fields a query names, and still draws the page again when one changes", async () => {
    const post = publish("posts", { title: "Soup", slug: "soup", body: para("Long words") });
    const r = new Renderer({
      broker,
      theme: themeWith(
        `async ({ content }) => <p>{(await content.posts.find({ fields: { title: true, nothing: true } })).map((p) => Object.keys(p) + p.title + p.url)}</p>`,
      ),
    });
    expect(await inside(r)).toBe("title,id,type,slug,url,status,editedAt,versionSoup/blog/soup");
    broker.updateDraft(owner, post.id, { title: "Stew" }, { baseVersionId: post.versionId });
    broker.publish(owner, post.id);
    expect(await inside(r)).toBe("title,id,type,slug,url,status,editedAt,versionStew/blog/soup");
  });

  it("finds content by its name, never a draft, and draws the page again when it changes", async () => {
    const cat = publish("categories", { name: "Dinner", slug: "dinner" });
    const post = publish("posts", { title: "Soup", slug: "soup", categories: [cat.id] });
    broker.createDraft(owner, "posts", { title: "Secret", slug: "secret" });
    const of = (body: string) =>
      new Renderer({ broker, theme: themeWith(`async ({ content }) => <p>{${body}}</p>`) });
    const r = of(
      `(await content.posts.find({ with: { categories: true } })).map((p) => p.title + p.url + p.categories[0].name + p.status)`,
    );
    expect(await inside(r)).toBe("Soup/blog/soupDinnerpublished");
    broker.updateDraft(owner, post.id, { title: "Stew" }, { baseVersionId: post.versionId });
    expect(await inside(r)).toBe("Soup/blog/soupDinnerpublished");
    broker.publish(owner, post.id);
    expect(await inside(r)).toBe("Stew/blog/soupDinnerpublished");
    for (const no of [
      "(await content.posts.find({ drafts: true })).length",
      '(await content.posts.find({ query: { status: "draft" } })).length',
      "await content.posts.find().remove()",
      "(await content.posts.create({ title: 'X' })).id",
    ])
      expect((await of(no).render("/")).status).toBe(500);
  });

  it("gives what's worked out from the text without the text", async () => {
    publish("posts", {
      title: "Soup",
      slug: "soup",
      body: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Hot " },
              { type: "text", text: "lent", marks: [{ type: "bold" }] },
              { type: "text", text: "il soup." },
            ],
          },
          { type: "embed", attrs: { url: "https://youtu.be/abcdefghij1" } },
          { type: "paragraph", content: [{ type: "text", text: "Serve warm." }] },
        ],
      },
    });
    const r = new Renderer({
      broker,
      theme: themeWith(
        `async ({ content }) => <p>{(await content.posts.find({ fields: { title: true, words: true, summary: true, embeds: true } })).map((p) => JSON.stringify([p.title, p.body ?? "no text", p.words, p.summary, p.embeds]))}</p>`,
      ),
    });
    expect((await inside(r))?.replaceAll("&quot;", '"')).toBe(
      '["Soup","no text",5,"Hot lentil soup. Serve warm.",["https://youtu.be/abcdefghij1"]]',
    );
  });

  it("sends a page it keeps while another is still being drawn", async () => {
    const r = new Renderer({
      broker,
      theme: themeWith(
        "() => { const until = Date.now() + 300; while (Date.now() < until) {} return <p>Slow</p>; }",
      ),
    });
    expect((await r.render("/kept")).status).toBe(404);
    const done: string[] = [];
    const slow = r.render("/").then(() => done.push("slow"));
    await r.render("/kept").then(() => done.push("kept"));
    await slow;
    expect(done).toEqual(["kept", "slow"]);
  });

  it("refuses fields that don't say true or false", async () => {
    const r = new Renderer({
      broker,
      theme: themeWith(
        `async ({ content }) => <p>{(await content.posts.find({ fields: "title" })).length}</p>`,
      ),
    });
    expect((await r.render("/")).status).toBe(500);
  });

  it("asks the site once for an item read many times, and gives each read its own copy", async () => {
    const cat = publish("categories", { name: "Dinner", slug: "dinner" });
    publish("posts", { title: "Soup", slug: "soup", categories: [cat.id] });
    let gets = 0;
    const get = broker.get.bind(broker);
    broker.get = ((...args: Parameters<typeof get>) => {
      gets++;
      return get(...args);
    }) as typeof get;
    const r = new Renderer({
      broker,
      theme: themeWith(`async ({ content }) => {
  const [post] = await content.posts.find();
  const name = async () => (await post.related("categories"))[0].name;
  (await post.related("categories"))[0].name = "Changed";
  return <p>{[await name(), await name(), await name()].join(",")}</p>;
}`),
    });
    expect(await inside(r)).toBe("Dinner,Dinner,Dinner");
    expect(gets).toBe(1);
  });
});
