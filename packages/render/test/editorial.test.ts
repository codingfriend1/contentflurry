import { fileURLToPath } from "node:url";
import {
  Broker,
  contrastRatio,
  openDatabase,
  type Principal,
  themeOptionVars,
} from "@contentflurry/core";
import { markdownToDoc } from "@contentflurry/text";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type LoadedTheme, loadTheme, Renderer } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const dir = fileURLToPath(new URL("../../../themes/editorial", import.meta.url));
const clock = () => new Date("2026-12-14T00:00:00.000Z");

let theme: LoadedTheme;
let broker: Broker;
let renderer: Renderer;

function publish(type: string, data: Record<string, unknown>) {
  return broker.publish(owner, broker.createDraft(owner, type, data).id);
}

beforeAll(() => {
  theme = loadTheme(dir);
});

beforeEach(() => {
  broker = new Broker({ db: openDatabase(":memory:"), clock });
  renderer = new Renderer({ broker, theme, clock });
  publish("branding", { title: "Test Site", tagline: "Words" });
});

describe("editorial theme", () => {
  it("ships its web font and nothing oversized", () => {
    expect(Object.keys(theme.fonts).sort()).toEqual([
      "source-serif-4-latin-wght-italic.woff2",
      "source-serif-4-latin-wght-normal.woff2",
    ]);
    expect(theme.css).toContain("/_theme/fonts/source-serif-4-latin-wght-normal.woff2");
  });

  it("renders home with a lead story, topics and cards, hiding catch-all categories", async () => {
    const all = publish("categories", { name: "Everything", slug: "all" });
    const grace = publish("categories", {
      name: "Grace",
      slug: "grace",
      description: "About grace",
    });
    for (const [i, title] of ["Older", "Newer", "Newest"].entries()) {
      publish("posts", {
        title,
        slug: title.toLowerCase(),
        body: markdownToDoc("Some words here."),
        publishedAt: `2026-0${i + 1}-01T00:00:00.000Z`,
        categories: i === 0 ? [all.id] : [all.id, grace.id],
      });
    }
    const r = await renderer.render("/");
    expect(r.status).toBe(200);
    expect(r.html).toContain('class="lead-title"><a href="/blog/newest">Newest</a>');
    expect(r.html).toContain('<p class="eyebrow">Grace</p>');
    expect(r.html).toContain('class="topic-name">Grace</span>');
    expect(r.html).not.toContain('class="topic-name">Everything');
    expect(r.html).toContain('href="/_theme/tokens.css"');
  });

  it("gives articles a table of contents that links to heading anchors", async () => {
    publish("posts", {
      title: "Long read",
      slug: "long",
      body: markdownToDoc("## One\n\nA\n\n### Two\n\nB\n\n## One\n\nC"),
      publishedAt: "2026-01-01T00:00:00.000Z",
    });
    const r = await renderer.render("/blog/long");
    expect(r.html).toContain('<a href="#one">One</a>');
    expect(r.html).toContain('<a href="#one-2">One</a>');
    expect(r.html).toContain('<h2 id="one">One</h2>');
    expect(r.html).toContain('<h3 id="two">Two</h3>');
    expect(r.html).toContain('<h2 id="one-2">One</h2>');
    expect(r.html).toContain("1 min read");
  });

  it("lists a category's posts on its archive", async () => {
    const cat = publish("categories", { name: "Grace", slug: "grace" });
    publish("posts", {
      title: "In it",
      slug: "in",
      body: markdownToDoc("x"),
      categories: [cat.id],
    });
    publish("posts", { title: "Not in it", slug: "out", body: markdownToDoc("x") });
    const r = await renderer.render("/category/grace");
    expect(r.html).toContain("In it");
    expect(r.html).not.toContain("Not in it");
    expect(r.html).toContain("1 article");
  });

  it("keeps older articles within reach, and gives ones without a picture bigger words", async () => {
    for (let n = 1; n <= 12; n++)
      publish("posts", {
        title: `Post ${n}`,
        slug: `post-${n}`,
        body: markdownToDoc("Words."),
        publishedAt: new Date(Date.UTC(2026, 0, n)).toISOString(),
      });
    const { html = "" } = await renderer.render("/");
    expect(html).toContain('href="/blog/post-3"');
    expect(html).not.toContain('href="/blog/post-2"');
    const next = /href="([^"#]*)[^"]*">Show more</.exec(html)?.[1] ?? "";
    const all = (await renderer.render(next)).html ?? "";
    expect(all).toContain('href="/blog/post-1"');
    expect(all).not.toContain("Show more");
    expect(all.match(/card-words/g)).toHaveLength(11);
  });

  it("has readable colors in every set, light and dark", () => {
    const palette = theme.options.colors;
    if (palette?.kind !== "palette") throw new Error("no palette");
    for (const id of Object.keys(palette.choices)) {
      const v = themeOptionVars(theme.options, { colors: id });
      for (const set of ["--cf-color", "--dark"])
        for (const [text, back] of [
          ["text", "background"],
          ["text", "surface"],
          ["heading", "background"],
          ["heading", "surface"],
          ["accent", "background"],
          ["accent", "surface"],
          ["on-accent", "accent"],
        ])
          expect(
            contrastRatio(String(v[`${set}-${text}`]), String(v[`${set}-${back}`])),
            `${id}: ${set} ${text} on ${back}`,
          ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
