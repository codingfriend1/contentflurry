import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Broker, openDatabase, type Principal } from "@contentflurry/core";
import { f } from "@contentflurry/schema";
import { docToMarkdown, markdownToDoc } from "@contentflurry/text";
import { beforeEach, describe, expect, it } from "vitest";
import { docToBlocks } from "../src/blocks.ts";
import { readExport } from "../src/export-file.ts";
import { importWordPress, readWordPress, toWordPress, zipOf } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4]);
const home = "https://garden.example";
const nothing = async () => {
  throw new Error("Nothing should be asked for");
};

const books = {
  label: "Books",
  one: "Book",
  route: "/books/:slug",
  titleField: "title",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ required: true, unique: true }),
    body: f.richText(),
    pages: f.number(),
    genres: f.choice({ poems: "Poems", tales: "Tales" }, { many: true }),
    price: f.number({ sensitive: true }),
  },
};
const messages = {
  label: "Messages",
  one: "Message",
  titleField: "from",
  fields: { from: f.text() },
};

const makeBroker = (types = {}) => {
  const broker = new Broker({
    db: openDatabase(":memory:"),
    types,
    mediaDir: mkdtempSync(join(tmpdir(), "cf-wp-")),
  });
  return broker;
};
let broker: Broker;
const live = (type: string, data: Record<string, unknown>) =>
  broker.publish(owner, broker.createDraft(owner, type, data).id).id;
const bytes = (xml: string) => new TextEncoder().encode(xml);
const read = (xml: string) => readExport([{ name: "site.xml", bytes: bytes(xml) }], nothing);

beforeEach(() => {
  broker = makeBroker({ books, messages });
});

describe("a site for WordPress", () => {
  it("has posts, pages, categories, tags and images where WordPress looks for them", () => {
    live("branding", {
      title: "Anna's Garden",
      tagline: "Small & green",
      timezone: "America/Chicago",
    });
    const image = broker.images.create(owner, {
      filename: "Leek 1.png",
      bytes: png,
      alt: "A leek",
    });
    const soil = live("categories", { name: "Soil", slug: "soil", description: "About dirt" });
    const autumn = live("tags", { name: "Autumn", slug: "autumn" });
    const about = live("pages", { title: "About", slug: "about" });
    live("pages", { title: "Me", slug: "me", parent: about });
    live("posts", {
      title: "Leaves ]]> & <mud>",
      slug: "leaves",
      excerpt: "Rake them.",
      cover: image.id,
      categories: [soil],
      tags: [autumn],
      publishedAt: "2026-11-02T18:30:00Z",
      searchDescription: "How to use leaves",
      body: markdownToDoc(`Look:\n\n![A leek](${image.url})`),
    });
    broker.createDraft(owner, "posts", { title: "Later", slug: "later" });

    const out = toWordPress(broker, owner, `${home}/`);
    expect(out.counts).toEqual({
      posts: 2,
      pages: 2,
      others: 0,
      categories: 1,
      tags: 1,
      images: 1,
      comments: 0,
    });
    expect(out.plugin).toBeNull();
    const site = read(out.xml);
    expect(site).toMatchObject({ root: home, title: "Anna's Garden", tagline: "Small & green" });
    expect(site.categories).toMatchObject([
      { slug: "soil", name: "Soil", description: "About dirt" },
    ]);
    expect(site.media).toMatchObject([{ source_url: home + image.url, alt_text: "A leek" }]);
    const [post, draft] = site.posts;
    expect(post).toMatchObject({
      slug: "leaves",
      status: "publish",
      // As HTML, or WordPress would take the last word for a tag.
      title: { rendered: "Leaves ]]&gt; &amp; &lt;mud&gt;" },
      excerpt: { rendered: "Rake them." },
      // On the site's own clock, and in UTC.
      date: "2026-11-02T12:30:00",
      date_gmt: "2026-11-02T18:30:00",
      featured_media: site.media[0]?.id,
      categories: [site.categories[0]?.id],
      tags: [site.tags[0]?.id],
      link: `${home}/blog/leaves/`,
      fields: { _yoast_wpseo_metadesc: "How to use leaves" },
    });
    expect(draft).toMatchObject({ slug: "later", status: "draft", link: "" });
    // Under “About”, WordPress would move it to /about/me.
    expect(site.pages.map((page) => page.parent)).toEqual([0, 0]);
    expect(out.notes.join()).toContain("1 page is under another page here");
    expect(out.xml).toContain(`src="${home}${image.url}"`);
    expect(out.steps).toContainEqual({
      where: "Settings → Permalinks",
      what: "Custom structure",
      value: "/blog/%postname%/",
    });
  });

  it("comes back the same through our own import", async () => {
    const text = [
      "Some **bold**, *slanted* and `code` words, a [link](/about) and a note.[^1]",
      "## A heading",
      "- One\n- Two\n    - Deeper",
      "1. First\n2. Second",
      "> Said by someone",
      "```\nlet a = [1] < 2;\n```",
      "| Plant | Month |\n| --- | --- |\n| Leek | May |",
      "---",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "[^1]: The note, *also* slanted.",
    ].join("\n\n");
    live("pages", { title: "About", slug: "about" });
    live("posts", { title: "All of it", slug: "all", body: markdownToDoc(text) });
    const { xml } = toWordPress(broker, owner, home);

    const other = makeBroker();
    await importWordPress(
      other,
      owner,
      await readWordPress(other, owner, [{ name: "a.xml", bytes: bytes(xml) }]),
      { publish: true, fetcher: nothing },
    );
    const mine = broker.bySlug(owner, "posts", "all");
    const theirs = other.bySlug(owner, "posts", "all");
    const plain = (doc: typeof mine) =>
      docToMarkdown(doc?.data.body as never).replace(/\[\^[\w-]+\]/g, "[^n]");
    // WordPress keeps lines without a name above them, so only that differs.
    expect(plain(theirs)).toBe(plain(mine));
  });

  it("says what visitors read now, and keeps what was only for members private", () => {
    const id = live("posts", { title: "Before", slug: "one" });
    broker.updateDraft(
      owner,
      id,
      { title: "After" },
      {
        baseVersionId: broker.get(owner, id, { drafts: true }).versionId,
      },
    );
    const members = live("posts", { title: "Secret", slug: "two" });
    broker.sharing.setAudience(owner, members, "team");
    const out = toWordPress(broker, owner, home);
    expect(read(out.xml).posts.map((p) => [p.title?.rendered, p.status])).toEqual([
      ["Before", "publish"],
      ["Secret", "private"],
    ]);
    expect(out.xml).not.toContain("After");
    expect(out.notes.join("\n")).toMatch(/1 item was only for members/);
    expect(out.notes.join("\n")).toMatch(/1 live item has changes/);
  });

  it("brings its own types with a plugin for them, and leaves private ones and sensitive fields", () => {
    live("books", {
      title: "Emma's",
      slug: "emma",
      pages: 320,
      genres: ["poems", "tales"],
      price: 1250,
    });
    broker.createDraft(owner, "messages", { from: "someone@example.com" });
    const out = toWordPress(broker, owner, home);
    expect(read(out.xml).kinds).toMatchObject([
      {
        type: "books",
        items: [
          {
            slug: "emma",
            fields: { pages: "320", genres: 'a:2:{i:0;s:5:"poems";i:1;s:5:"tales";}' },
          },
        ],
      },
    ]);
    expect(out.xml).not.toContain("1250");
    expect(out.xml).not.toContain("someone@example.com");
    expect(out.plugin).toContain("register_post_type(\n\t\t'books'");
    expect(out.plugin).toContain("array( 'slug' => 'books', 'with_front' => false )");
    expect(out.notes.join("\n")).toMatch(/Messages: only people who work here/);
  });

  it("names people as the site does, and never says what their account is called", () => {
    const anna: Principal = { ...owner, id: "user:anna", name: "Anna Fullname" };
    broker.principal(anna);
    broker.staff.setPublicName(anna, "Anna");
    broker.publish(anna, broker.createDraft(anna, "posts", { title: "Hi", slug: "hi" }).id);
    const { xml } = toWordPress(broker, anna, home);
    expect(xml).toContain("<wp:author_display_name><![CDATA[Anna]]>");
    expect(xml).not.toContain("Fullname");
  });

  it("has comments and their answers, with the address of whoever wrote them", () => {
    const id = live("posts", { title: "Hello", slug: "hello" });
    broker.mail.save(owner, "secret", {
      host: "smtp.example.com",
      port: 465,
      password: "pw",
      fromAddress: "site@example.com",
      topics: ["access"],
    });
    broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 7 });
    broker.comments.saveSettings(owner, { types: ["posts"], approve: "first" });
    broker.comments.bringIn(owner, "test", [
      {
        key: "a",
        on: id,
        to: null,
        name: "Ben",
        email: "ben@example.com",
        text: "Nice <b>",
        at: "2026-11-01T00:00:00Z",
        role: null,
      },
      {
        key: "b",
        on: id,
        to: "a",
        name: "Cy",
        text: "Yes",
        at: "2026-11-02T00:00:00Z",
        role: null,
        waiting: true,
      },
    ]);
    const { xml, counts } = toWordPress(broker, owner, home);
    expect(counts.comments).toBe(2);
    expect(xml).toContain("<wp:comment_author_email><![CDATA[ben@example.com]]>");
    expect(xml).toContain("Nice &lt;b&gt;");
    expect(xml).toMatch(/\[Yes\].*?comment_approved><!\[CDATA\[0\]\].*?<wp:comment_parent>1</);
  });

  it("keeps a menu with what's in its dropdowns", () => {
    live("menus", {
      name: "Main",
      slug: "main",
      items: [
        { label: "Blog", url: "/blog", children: [{ label: "Soil", url: "/category/soil" }] },
      ],
    });
    const { xml } = toWordPress(broker, owner, home);
    expect(xml).toContain("<wp:term_slug><![CDATA[main]]></wp:term_slug>");
    const parent = /<title><!\[CDATA\[Blog\]\]><\/title>.*?<wp:post_id>(\d+)/.exec(xml)?.[1];
    expect(xml).toContain(
      `<![CDATA[_menu_item_menu_item_parent]]></wp:meta_key><wp:meta_value><![CDATA[${parent}]]>`,
    );
  });

  it("numbers pages and posts in the order someone gave them", () => {
    const [about, visit] = [
      live("pages", { title: "About", slug: "about" }),
      live("pages", { title: "Visit", slug: "visit" }),
    ];
    const sow = live("posts", { title: "Sow", slug: "sow" });
    broker.order.set(owner, "posts", [sow]);
    broker.order.set(owner, "pages", [visit, about]);
    const { xml } = toWordPress(broker, owner, home);
    const place = (title: string) =>
      new RegExp(`CDATA\\[${title}\\]\\]></title>.*?<wp:menu_order>(\\d+)`).exec(xml)?.[1];
    expect([place("Visit"), place("About"), place("Sow")]).toEqual(["1", "2", "1"]);
  });
});

describe("a text as WordPress's blocks", () => {
  const warnings: string[] = [];
  const blocks = (markdown: string) =>
    docToBlocks(markdownToDoc(markdown), {
      image: (src) => home + src,
      link: (href) => href,
      warn: (message) => warnings.push(message),
    }).html;

  it("writes each block as WordPress's editor does", () => {
    expect(blocks("Hi")).toBe("<!-- wp:paragraph -->\n<p>Hi</p>\n<!-- /wp:paragraph -->");
    expect(blocks("### Small")).toBe(
      '<!-- wp:heading {"level":3} -->\n<h3 class="wp-block-heading" id="small">Small</h3>\n<!-- /wp:heading -->',
    );
    expect(blocks("- One")).toBe(
      '<!-- wp:list -->\n<ul class="wp-block-list"><!-- wp:list-item -->\n<li>One</li>\n<!-- /wp:list-item --></ul>\n<!-- /wp:list -->',
    );
  });

  it("lets nothing in a text become code or a shortcode", () => {
    expect(blocks("```\n[gallery] <b>\n```")).toContain("&#91;gallery] &lt;b&gt;");
    expect(blocks("<script>alert(1)</script>\n\n<div>Kept</div>")).not.toContain("<script");
  });
});

it("makes a zip that opens", async () => {
  const { execFileSync } = await import("node:child_process");
  const file = join(mkdtempSync(join(tmpdir(), "cf-zip-")), "a.zip");
  writeFileSync(file, zipOf("a/b.php", "<?php // é"));
  expect(execFileSync("unzip", ["-p", file, "a/b.php"]).toString()).toBe("<?php // é");
  expect(execFileSync("unzip", ["-t", file]).toString()).toContain("No errors");
});
