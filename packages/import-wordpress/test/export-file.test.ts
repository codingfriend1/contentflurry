import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Broker, openDatabase, type Principal } from "@contentflurry/core";
import { f, type } from "@contentflurry/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { isMarkdown, rawToHtml } from "../src/classic.ts";
import { htmlToDoc } from "../src/html.ts";
import {
  type Fetcher,
  type FieldChoice,
  fieldsOf,
  importWordPress,
  optionsOf,
  readWordPress,
  writersOf,
} from "../src/index.ts";
import { readPhp } from "../src/php.ts";
import { zoneFrom } from "../src/zone.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const site = "https://old.example";
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4]);
const cdata = (text: string) => `<![CDATA[${text.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;

interface Item {
  type?: string;
  status?: string;
  title?: string;
  name?: string;
  link?: string;
  content?: string;
  date?: string;
  password?: string;
  parent?: number;
  order?: number;
  more?: string;
}
const item = (id: number, i: Item = {}) => `<item>
  <title>${cdata(i.title ?? `Item ${id}`)}</title>
  <link>${i.link ?? `${site}/articles/${i.name ?? `item-${id}`}/`}</link>
  <dc:creator>${cdata("ruth_login")}</dc:creator>
  <guid isPermaLink="false">${site}/?p=${id}</guid>
  <description></description>
  <content:encoded>${cdata(i.content ?? "Hello.")}</content:encoded>
  <excerpt:encoded>${cdata("")}</excerpt:encoded>
  <wp:post_id>${id}</wp:post_id>
  <wp:post_date>${cdata(i.date ?? "2024-03-03 17:00:00")}</wp:post_date>
  <wp:post_date_gmt>${cdata(i.date ?? "2024-03-03 23:00:00")}</wp:post_date_gmt>
  <wp:comment_status>${cdata("open")}</wp:comment_status>
  <wp:post_name>${cdata(i.name ?? `item-${id}`)}</wp:post_name>
  <wp:status>${cdata(i.status ?? "publish")}</wp:status>
  <wp:post_parent>${i.parent ?? 0}</wp:post_parent>
  <wp:menu_order>${i.order ?? 0}</wp:menu_order>
  <wp:post_type>${cdata(i.type ?? "post")}</wp:post_type>
  <wp:post_password>${cdata(i.password ?? "")}</wp:post_password>
  ${i.more ?? ""}
</item>`;
const comment = (id: number, approved: string, text: string, parent = 0) => `<wp:comment>
  <wp:comment_id>${id}</wp:comment_id>
  <wp:comment_author>${cdata("Ann")}</wp:comment_author>
  <wp:comment_author_email>${cdata("ann@private.example")}</wp:comment_author_email>
  <wp:comment_author_url>https://ann.example</wp:comment_author_url>
  <wp:comment_author_IP>${cdata("203.0.113.9")}</wp:comment_author_IP>
  <wp:comment_date>${cdata("2024-03-05 09:00:00")}</wp:comment_date>
  <wp:comment_date_gmt>${cdata("2024-03-05 15:00:00")}</wp:comment_date_gmt>
  <wp:comment_content>${cdata(text)}</wp:comment_content>
  <wp:comment_approved>${cdata(approved)}</wp:comment_approved>
  <wp:comment_type>${cdata("comment")}</wp:comment_type>
  <wp:comment_parent>${parent}</wp:comment_parent>
  <wp:comment_user_id>0</wp:comment_user_id>
</wp:comment>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:postmeta>`;

const file = (items: string[], { name = "export.xml", at = site, header = "" } = {}) => ({
  name,
  bytes: new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8" ?>
<!-- This is a WordPress eXtended RSS file -->
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/"><channel>
<title>Old &amp; Gold</title><link>${at}</link><description>A blog</description>
<wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${at}</wp:base_site_url><wp:base_blog_url>${at}</wp:base_blog_url>
<wp:author><wp:author_id>7</wp:author_id><wp:author_login>${cdata("ruth_login")}</wp:author_login><wp:author_email>${cdata("ruth@private.example")}</wp:author_email><wp:author_display_name>${cdata("Ruth")}</wp:author_display_name></wp:author>
${header}
<image><url>${site}/icon.png</url><title>Icon title</title><link>${site}</link></image>
${items.join("\n")}
</channel></rss>
`),
});
const picture = item(50, {
  type: "attachment",
  status: "inherit",
  title: "Coin",
  parent: 10,
  more: `<wp:attachment_url>${cdata(`${site}/wp-content/uploads/2024/01/coin.png`)}</wp:attachment_url>
  ${meta("_wp_attachment_image_alt", "A coin")}
  ${meta("_wp_attachment_metadata", 'a:3:{s:5:"width";i:900;s:4:"file";s:16:"2024/01/coin.png";s:5:"sizes";a:1:{s:6:"medium";a:1:{s:4:"file";s:16:"coin-300x200.png";}}}')}`,
});

const asked: string[] = [];
const online: Fetcher = async (url) => {
  asked.push(url);
  const bytes = url.endsWith(".png") ? png : new Uint8Array();
  return { url, status: bytes.length ? 200 : 404, headers: new Headers(), bytes };
};
const offline: Fetcher = async () => {
  throw new Error("getaddrinfo ENOTFOUND");
};

let broker: Broker;
let db: ReturnType<typeof openDatabase>;
beforeEach(() => {
  asked.length = 0;
  db = openDatabase(":memory:");
  broker = new Broker({ db, mediaDir: mkdtempSync(join(tmpdir(), "cf-export-")) });
});
const bring = (files: ReturnType<typeof file>[], more = {}) =>
  importWordPress(broker, owner, files, { fetcher: online, publish: true, ...more });
const drafts = (type = "posts") => broker.find(owner, type, { drafts: true, limit: 50 });
const find = (title: string) => drafts().find((d) => d.data.title === title);

describe("a WordPress export file", () => {
  it("brings what was never public, as drafts or for the team", async () => {
    const report = await bring([
      file([
        item(1, { title: "Out" }),
        item(2, {
          title: "Half done & dusted",
          name: "",
          status: "draft",
          link: `${site}/?p=2`,
          date: "0000-00-00 00:00:00",
        }),
        item(3, { title: "Mine only", status: "private" }),
        item(4, { title: "For review", status: "pending", link: `${site}/?p=4` }),
        item(5, { title: "Locked", password: "hunter2" }),
        item(6, { title: "Thrown away", status: "trash" }),
        item(7, { title: "Soon", status: "future", date: "2999-01-01 10:00:00" }),
        item(8, { title: "Was soon", status: "future", date: "2020-01-01 10:00:00" }),
        item(9, { title: "Autosaved", status: "auto-draft" }),
        item(10, { title: "Mug", type: "product" }),
        item(11, { type: "nav_menu_item" }),
      ]),
    ]);
    expect(report.counts.posts).toEqual({ created: 7, alreadyImported: 0, failed: 0 });
    expect(
      broker.find(owner, "posts", { limit: 50 }).map((d) => [d.data.title, d.audience]),
    ).toEqual([
      ["Mine only", "team"],
      ["Out", "everyone"],
    ]);
    expect(find("Half done & dusted")).toMatchObject({ slug: "half-done-dusted" });
    expect(find("Half done & dusted")?.data.publishedAt).toBeUndefined();
    expect(find("Mine only")?.data.publishedAt).toBe("2024-03-03T23:00:00Z");
    expect(find("Thrown away")).toBeUndefined();
    expect(broker.schedule.of(owner, String(find("Soon")?.id))?.publishAt).toBe(
      "2999-01-01T10:00:00.000Z",
    );
    expect(broker.schedule.of(owner, String(find("Was soon")?.id))).toBeNull();
    const notes = report.notes.join("\n");
    expect(notes).toContain(
      "6 posts and pages weren't public on the old site: 1 not finished, 1 private, 1 waiting for review, 1 behind a password, 2 scheduled.",
    );
    expect(notes).toContain("1 item in the old site's trash");
    expect(notes).toContain("1 of “Product”, which stayed behind");
    expect(notes).not.toContain("nav_menu_item");
    expect(report.steps.map((s) => s.about)).toEqual(["timezone"]);
    // Nothing leads to a draft, and the home page isn't taken by one without an address.
    expect(broker.resolvePath(owner, "/").kind).not.toBe("redirect");
  });

  it("keeps the address of a commenter with their comment, and nowhere else", async () => {
    await bring([file([item(1, { title: "Out", more: comment(1, "1", "Hello") })])]);
    expect(broker.comments.withAddress(owner, "ann@private.example")).toBe(1);
    const { on } = broker.comments.list(owner, { show: "shown" }).comments[0] ?? {};
    expect(JSON.stringify(broker.comments.forPage(on?.id ?? ""))).not.toContain("private.example");
    expect(JSON.stringify(broker.comments.list(owner, { show: "shown" }))).not.toContain(
      "private.example",
    );
  });

  it("takes comments still waiting, and nothing private about anyone", async () => {
    const files = [
      file([
        item(1, {
          title: "Out",
          more:
            comment(1, "1", "Line one\nline two\n\nNew <b>part</b>") +
            comment(2, "0", "Waiting one", 1) +
            comment(3, "trash", "Thrown away"),
        }),
      ]),
    ];
    const report = await bring(files, { addresses: false });
    expect(report.counts.comments.created).toBe(2);
    expect(report.notes.join()).toContain("1 comment was still waiting for approval");
    const rows = db
      .prepare(
        `SELECT json_extract(v.data, '$.text') AS body, d.status, d.created_at AS at FROM documents d
         JOIN versions v ON v.document_id = d.id WHERE d.type = 'comments' ORDER BY d.status DESC`,
      )
      .all();
    expect(rows).toEqual([
      {
        body: "Line one\nline two\n\nNew part",
        status: "published",
        at: "2024-03-05T15:00:00.000Z",
      },
      { body: "Waiting one", status: "draft", at: "2024-03-05T15:00:00.000Z" },
    ]);
    const waiting = db
      .prepare("SELECT id FROM documents WHERE type = 'comments' AND status = 'draft'")
      .get();
    broker.comments.approve(owner, String((waiting as { id: string }).id));
    expect(
      db
        .prepare(
          "SELECT count(*) AS n FROM documents WHERE type = 'comments' AND status = 'published'",
        )
        .get(),
    ).toEqual({ n: 2 });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[];
    const everything = tables
      .map(({ name }) => JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()))
      .join();
    expect(everything).toContain("Waiting one");
    for (const secret of ["private.example", "ruth_login", "203.0.113.9", "ann.example"])
      expect(everything).not.toContain(secret);
  });

  it("brings pictures, their sizes, categories and who wrote it", async () => {
    await bring([
      file(
        [
          picture,
          item(10, {
            title: "On coins",
            name: "on-coins",
            content: `Look:\n\n<img src="${site}/wp-content/uploads/2024/01/coin-300x200.png" alt="">`,
            more: `<category domain="category" nicename="faith">${cdata("Faith & life")}</category>
              <category domain="post_tag" nicename="hope">${cdata("Hope")}</category>${meta("_thumbnail_id", "50")}`,
          }),
        ],
        {
          header: `<wp:category><wp:term_id>2</wp:term_id><wp:category_nicename>${cdata("faith")}</wp:category_nicename><wp:category_parent></wp:category_parent><wp:cat_name>${cdata("Faith & life")}</wp:cat_name></wp:category>`,
        },
      ),
    ]);
    const post = broker.bySlug(owner, "posts", "on-coins");
    const cover = broker.images.get(owner, String(post?.data.cover));
    expect(cover?.alt).toBe("A coin");
    expect(JSON.stringify(post?.data.body)).toContain(cover?.url);
    expect(asked.filter((u) => u.endsWith(".png"))).toHaveLength(1);
    expect(broker.get(owner, String([post?.data.categories].flat()[0])).data.name).toBe(
      "Faith & life",
    );
    expect(broker.bySlug(owner, "tags", "hope")?.data.name).toBe("Hope");
    expect(writersOf(await readWordPress(broker, owner, [file([item(1)])]))).toMatchObject([
      { id: 7, name: "Ruth" },
    ]);
    expect(broker.resolvePath(owner, "/articles/on-coins").kind).toBe("document");
  });

  it("adds only what's new when the same site, or another part of it, comes again", async () => {
    const tagged = `<category domain="category" nicename="faith">${cdata("Faith")}</category>`;
    await bring([file([item(1, { more: tagged })])]);
    const header = `<wp:category><wp:term_id>2</wp:term_id><wp:category_nicename>${cdata("faith")}</wp:category_nicename><wp:cat_name>${cdata("Faith")}</wp:cat_name></wp:category>`;
    // One part has www in its address, as when the owner first typed it without.
    const again = await bring([
      file([item(1, { more: tagged })], { header, at: "https://www.old.example" }),
      file([item(2), item(1)], { name: "two.xml", at: "https://www.old.example/" }),
    ]);
    expect(again.counts.posts).toEqual({ created: 1, alreadyImported: 1, failed: 0 });
    expect(drafts()).toHaveLength(2);
    expect(drafts("categories")).toHaveLength(1);
  });

  it("brings what a category or tag says about itself, and its own fields where they're chosen", async () => {
    const termMeta = (key: string, value: string) =>
      `<wp:termmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:termmeta>`;
    const header = `<wp:category><wp:term_id>2</wp:term_id><wp:category_nicename>${cdata("faith")}</wp:category_nicename><wp:cat_name>${cdata("Faith")}</wp:cat_name>${termMeta("subtitle", "On trust")}${termMeta("_edit_lock", "1:1")}</wp:category>
      <wp:tag><wp:term_id>3</wp:term_id><wp:tag_slug>${cdata("hope")}</wp:tag_slug><wp:tag_name>${cdata("Hope")}</wp:tag_name><wp:tag_description>${cdata("What we wait for")}</wp:tag_description>${termMeta("subtitle", "Waiting")}</wp:tag>`;
    const files = [file([item(1)], { header })];
    const { fields } = fieldsOf(await readWordPress(broker, owner, files, online));
    expect(fields.map((found) => [found.key, found.items.length])).toEqual([["subtitle", 2]]);
    const subtitle = fields[0]?.field;
    if (!subtitle) throw new Error("no field");
    await bring(files, { fields: new Map([["subtitle", { add: subtitle }]]) });
    expect(drafts("categories")[0]?.data).toMatchObject({ name: "Faith", subtitle: "On trust" });
    expect(drafts("tags")[0]?.data).toMatchObject({
      name: "Hope",
      description: "What we wait for",
      subtitle: "Waiting",
    });
  });

  it("stops before copying anything when images can't be had, and goes on without them if asked", async () => {
    const files = [
      file([
        picture,
        item(10, { name: "ten", content: '<img src="http://old.example/coin.png">' }),
      ]),
    ];
    await expect(bring(files, { fetcher: offline })).rejects.toThrow(/isn't answering/);
    expect(drafts()).toHaveLength(0);
    const report = await bring(files, { fetcher: offline, images: false });
    expect(report.counts.posts.created).toBe(1);
    expect(report.counts.images).toEqual({ created: 0, alreadyImported: 0, failed: 0 });
    expect(JSON.stringify(broker.bySlug(owner, "posts", "ten")?.data.body)).toContain(
      "https://old.example/coin.png",
    );
  });

  it("says what's wrong with a file it can't use", async () => {
    const whole = file([item(1)]);
    const refuse = (name: string, bytes: Uint8Array | string) =>
      bring([
        {
          name,
          bytes:
            typeof bytes === "string" ? new TextEncoder().encode(bytes) : new Uint8Array(bytes),
        },
      ]);
    await expect(refuse("a.xml", whole.bytes.slice(0, -60))).rejects.toThrow(/stops in the middle/);
    await expect(refuse("a.zip", "PK\u0003\u0004")).rejects.toThrow(/compressed folder/);
    await expect(refuse("a.wpress", "x")).rejects.toThrow(/All-in-One WP Migration/);
    await expect(refuse("a.csv", "id,title")).rejects.toThrow(/spreadsheet/);
    await expect(refuse("a.xml", "<rss><channel></channel></rss>")).rejects.toThrow(
      /isn't WordPress's own export file/,
    );
    await expect(bring([file([])])).rejects.toThrow(/no posts, pages or images/);
    await expect(
      bring([whole, file([item(2)], { name: "b.xml", at: "https://else.example" })]),
    ).rejects.toThrow(/another site/);
    expect(drafts()).toHaveLength(0);
  });

  it("needs someone who manages the site", async () => {
    const agent: Principal = { id: "agent:x", kind: "agent", name: "Agent", roles: ["claude"] };
    await expect(
      importWordPress(broker, agent, [file([item(1)])], { fetcher: online }),
    ).rejects.toThrow(/not allowed/);
  });
});

describe("text as it was typed", () => {
  const warned: string[] = [];
  const html = (raw: string) => {
    warned.length = 0;
    return rawToHtml(raw, {
      picture: (id) => (id === 1 ? { url: `${site}/a.png`, alt: 'A "b"' } : undefined),
      attached: [1],
      reusable: (id) => (id === 5 ? "<p>Shared</p>" : undefined),
      footnotes: [{ id: "n1", content: "Note" }],
      warn: (m) => warned.push(m),
    }).replace(/\n+/g, "");
  };

  it("is read as Markdown when that's what it is", () => {
    const text =
      "One[^1] and <em>two</em>\non a line\n\n## Part\n\n> A quote\n\n    Pushed in, with **bold**\n\nhttps://youtu.be/dQw4w9WgXcQ\n\n[^1]: A [source](https://a.example/)";
    const made = html(text);
    for (const part of [
      "<em>two</em>on a line</p>",
      "<h2>Part</h2>",
      "<blockquote><p>A quote</p></blockquote>",
      "<p>Pushed in, with <strong>bold</strong></p>",
      '<iframe src="https://youtu.be/dQw4w9WgXcQ">',
      '<a href="https://a.example/">source</a>',
    ])
      expect(made).toContain(part);
    const doc = JSON.stringify(
      htmlToDoc(made, { image: () => null, link: (to) => to, html: true, warn() {} }),
    );
    expect(doc).toContain('"type":"footnoteRef"');
    expect(doc).toContain('"type":"footnotes"');
    expect(html("## A\n[^1][^2]\n\n>\n\n[^1]: <div>\nb</div>\n[^2]: c")).toMatch(/id="fn2"/);
    expect(html("A list:\n- a\n- b\n- c")).toContain("<li>c</li>");
  });

  it("isn't taken for Markdown because of a sign or two", () => {
    for (const text of [
      "# 1 in the charts\n\nIt's 5 * 3 * 2, or 2**3.",
      "- by me\n- and you\n\n[gallery ids='1'] (see /more)",
      "#tag and *this* [1] (2020)",
      "Write <code>**bold**</code> or\n<pre>## Part\n[a](/b)</pre>",
      "<!-- wp:paragraph --><p>**Not** ## this</p><!-- /wp:paragraph -->",
    ])
      expect(isMarkdown(text), text).toBe(false);
  });

  it("gets its paragraphs and line breaks", () => {
    expect(html("One\ntwo\r\n\r\n<strong>Three</strong>\n<h2>Four</h2>\nFive")).toBe(
      "<p>One<br>two</p><p><strong>Three</strong></p><h2>Four</h2><p>Five</p>",
    );
    expect(html("<ul>\n<li>a</li>\n<li>b</li>\n</ul>")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(html("<pre>a\n\nb</pre>")).toBe("<pre>ab</pre>");
  });

  it("gets its players, galleries and captions", () => {
    expect(html("https://www.youtube.com/watch?v=abcdefghijk")).toContain(
      '<iframe src="https://www.youtube.com/watch?v=abcdefghijk">',
    );
    for (const video of [
      "[embed]https://youtu.be/abcdefghijk[/embed]",
      "[embedyt]https://www.youtube.com/watch?v=abcdefghijk[/embedyt]",
      '<!-- wp:embed {} --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">https://youtu.be/abcdefghijk</div></figure><!-- /wp:embed -->',
      "http://www.youtube.com/shorts/abcdefghijk",
    ])
      expect(html(video), video).toContain("<iframe");
    expect(
      html('<a href="https://youtu.be/abcdefghijk">https://youtu.be/abcdefghijk</a>'),
    ).not.toContain("<iframe");
    expect(html('[gallery ids="1"]')).toContain('alt="A &quot;b&quot;"');
    expect(html("[gallery]")).toContain("a.png");
    expect(
      html('[caption id="x" width="3"]<a href="/b"><img src="/a.png"></a> Words[/caption]'),
    ).toBe('<figure><a href="/b"><img src="/a.png"></a><figcaption>Words</figcaption></figure>');
    expect(html('[caption align="alignright"]<img src="/a.png"> Words[/caption]')).toContain(
      '<figure class="alignright">',
    );
    expect(html('[audio mp3="https://x.example/a.mp3"][/audio]')).toContain(
      '<audio controls src="https://x.example/a.mp3">',
    );
    expect(warned).toEqual([]);
    expect(html('He said [sic] [1] [contact-form-7 id="3"]')).toContain("[contact-form-7");
    expect(warned.join()).toContain("[contact-form-7]");
    expect(warned).toHaveLength(1);
  });

  it("gets what its blocks refer to", () => {
    const out = html(
      '<!-- wp:paragraph -->\n<p>Hi<sup data-fn="n1" class="fn"><a href="#n1" id="n1-link">1</a></sup></p>\n<!-- /wp:paragraph --><!-- wp:block {"ref":5} /--><!-- wp:latest-posts {"a":{"b":1}} /--><!-- wp:footnotes /-->',
    );
    expect(out).toContain("<p>Shared</p>");
    expect(out).toContain('<li id="n1">Note</li>');
    expect(out).not.toContain("wp:");
    expect(warned.join()).toContain("latest-posts");
  });
});

it("leaves out Markdown's names for a page's design, and keeps them in code", () => {
  const context = {
    picture: () => undefined,
    attached: [],
    reusable: () => undefined,
    footnotes: [],
    warn: () => {},
  };
  const out = rawToHtml(
    '## Title {#top .big}\n\n![A cat](https://old.example/cat.png){.alignright} Text\n\n{.lead}\n\nUse `{.alignright}` or [this](https://x.example){: .button target="_blank"} {really}',
    context,
  );
  expect(out).toContain("Title</h2>");
  expect(out).toContain("<code>{.alignright}</code>");
  expect(out.match(/alignright/g)).toHaveLength(1);
  expect(out).not.toMatch(/lead|button|#top/);
  expect(out).toContain("{really}");
});

it("works out the time zone from the times of the posts", () => {
  const at = (month: number, hours: number) => {
    const utc = new Date(Date.UTC(2023, month, 4, 12));
    return {
      utc: utc.toISOString().slice(0, 19),
      here: new Date(+utc + hours * 3_600_000).toISOString().slice(0, 19),
    };
  };
  const year = (winter: number, summer: number) =>
    Array.from({ length: 12 }, (_, m) => at(m, m > 3 && m < 10 ? summer : winter));
  expect(zoneFrom(year(-6, -5).filter((_, m) => m !== 10))).toBe("America/Chicago");
  expect(zoneFrom(year(1, 2))).toBe("Europe/Berlin");
  expect(zoneFrom(year(-11, -11))).toBe("Etc/GMT+11");
  expect(zoneFrom(year(0, 0))).toBe("UTC");
  expect(zoneFrom(year(-3, 5))).toBeNull();
  expect(zoneFrom([at(1, -6)])).toBeNull();
  // It was set to UTC for years, then to hours from it. One post is scheduled for long from now.
  const then = year(0, 0).map(({ here, utc }) => ({
    here: here.replace("2023", "2019"),
    utc: utc.replace("2023", "2019"),
  }));
  const later = { here: "2031-01-01T00:00:00", utc: "2031-01-01T05:00:00" };
  expect(zoneFrom([...then, ...year(-5, -5), later])).toBe("Etc/GMT+5");
});

describe("custom fields in an export file", () => {
  const acf = (id: number, key: string, label: string, about: string) =>
    item(id, { type: "acf-field", name: key, title: label, content: about });
  const made = [
    acf(
      90,
      "field_level",
      "How hard",
      'a:2:{s:4:"type";s:6:"select";s:7:"choices";a:2:{s:1:"e";s:4:"Easy";s:1:"h";s:4:"Hard";}}',
    ),
    acf(91, "field_photo", "Photo", 'a:1:{s:4:"type";s:5:"image";}'),
    acf(92, "field_rows", "Steps", 'a:1:{s:4:"type";s:8:"repeater";}'),
  ];
  const posts = [
    item(1, {
      title: "One",
      more: [
        meta("in_short", "First line\nSecond & last"),
        meta("pages", "120"),
        meta("event_day", "20240501"),
        meta("related", 'a:1:{i:0;s:1:"2";}'),
        meta("_related", "field_gone"),
        meta("level", "h"),
        meta("_level", "field_level"),
        meta("photo", "50"),
        meta("_photo", "field_photo"),
        meta("steps", "2"),
        meta("_steps", "field_rows"),
        meta("steps_0_text", "Mix"),
        meta("post_views_count", "19"),
        meta("rmp_avg_rating", "4.5"),
        meta("ratings_users", "3"),
        meta("overview", "Short"),
        meta("_edit_lock", "1700:1"),
        meta("empty", ""),
      ].join(""),
    }),
    item(2, { title: "Two", more: meta("pages", "many") + meta("in_short", "Two's") }),
  ];
  const all = () => file([...posts, picture, ...made]);
  const choose = async (...only: string[]) => {
    const { fields } = fieldsOf(await readWordPress(broker, owner, [all()], online));
    return new Map<string, FieldChoice>(
      fields.filter((f) => only.includes(f.key)).map((f) => [f.key, { add: f.field }]),
    );
  };

  it("finds them, and suggests what kind each is", async () => {
    const { fields, notes } = fieldsOf(await readWordPress(broker, owner, [all()], online));
    expect(
      Object.fromEntries(fields.map((f) => [f.key, [f.field.label, f.field.kind, f.items.length]])),
    ).toEqual({
      in_short: ["In short", "text", 2],
      pages: ["Pages", "text", 2],
      event_day: ["Event day", "datetime", 1],
      related: ["Related", "reference", 1],
      level: ["How hard", "choice", 1],
      photo: ["Photo", "media", 1],
      overview: ["Overview", "text", 1],
      post_views_count: ["Post views count", "number", 1],
      rmp_avg_rating: ["Rmp avg rating", "number", 1],
      ratings_users: ["Ratings users", "number", 1],
    });
    expect(fields.filter((f) => !f.wanted).map((f) => f.key)).toEqual([
      "post_views_count",
      "rmp_avg_rating",
      "ratings_users",
    ]);
    expect(fields[0]).toMatchObject({
      field: { multiline: true },
      example: "First line Second & last",
    });
    expect(notes.join()).toContain("“steps” stayed behind");
  });

  it("puts each where it was said, and only fills what's empty", async () => {
    const fields = await choose("event_day", "related", "level", "photo");
    fields.set("in_short", { into: "excerpt" });
    fields.set("pages", { add: { kind: "number", label: "Pages" } });
    const report = await bring([all()], { fields });
    const [one, two] = [find("One"), find("Two")];
    expect(one?.data).toMatchObject({
      excerpt: "First line\nSecond & last",
      pages: 120,
      event_day: "2024-05-01T17:00:00.000Z",
      // Every item has `related` already, so the field goes by another name.
      related_2: [two?.id],
      level: "h",
      photo: expect.any(String),
    });
    expect(one?.status).toBe("published");
    expect(two?.data).toMatchObject({ excerpt: "Two's" });
    expect(two?.data.pages).toBeUndefined();
    expect(report.notes.join()).toContain("One item had something in “Pages”");

    // Someone changes one here, and imports the file again for a field they left behind.
    broker.updateDraft(
      owner,
      String(two?.id),
      { excerpt: "Mine" },
      { baseVersionId: String(two?.versionId) },
    );
    const more = await choose("overview");
    more.set("in_short", { into: "excerpt" });
    await bring([all()], { fields: more });
    expect(find("One")).toMatchObject({
      status: "published",
      data: { overview: "Short", pages: 120 },
    });
    expect(find("Two")?.data.excerpt).toBe("Mine");
  });

  it("says what stayed behind when nobody chose", async () => {
    const report = await bring([all()]);
    expect(report.notes.join()).toContain(
      "The old site had custom fields, and they stayed behind: ",
    );
    expect(broker.fields.find(owner)).toEqual([]);
  });

  it("reads PHP's own lists without running anything", () => {
    expect(readPhp('a:2:{i:0;s:3:"é!";s:1:"b";a:1:{i:0;b:1;}}')).toEqual(
      new Map<string, unknown>([
        ["0", "é!"],
        ["b", new Map([["0", true]])],
      ]),
    );
    for (const bad of [
      'O:8:"stdClass":0:{}',
      'a:1:{i:0;O:1:"X":0:{}}',
      's:9:"x";',
      "a:9:{",
      // A length below zero would read the same part again, as many times as the list says.
      'a:999999999:{i:0;s:0:"";s:-8:"";}',
      "a:1:{i:0;i:1;}x",
      "hello",
    ])
      expect(readPhp(bad)).toBeUndefined();
  });
});

describe("content types in an export file", () => {
  const genre = (...names: string[]) =>
    names.map((n) => `<category domain="genre" nicename="x">${cdata(n)}</category>`).join("");
  const all = () =>
    file([
      item(1, { title: "Post", more: meta("read_next", "20") + meta("_read_next", "field_gone") }),
      item(20, {
        type: "books",
        title: "Emma",
        name: "emma",
        link: `${site}/library/emma/`,
        content: "Handsome, clever and rich.",
        more:
          genre("Novel", "Classic & old") +
          meta("pages", "474") +
          comment(5, "1", "Loved it") +
          `<category domain="category" nicename="old">${cdata("Old")}</category>`,
      }),
      item(21, {
        type: "books",
        title: "Persuasion",
        name: "persuasion",
        status: "draft",
        link: `${site}/?post_type=books&amp;p=21`,
        more: genre("Novel"),
      }),
      item(30, { type: "form", title: "Contact", link: `${site}/?form=contact` }),
    ]);
  const types = new Map([["books", { add: "Book" }]]);

  it("finds them, and tells what a plugin keeps from what visitors could open", async () => {
    const { kinds } = await readWordPress(broker, owner, [all()], online);
    expect(kinds.map((k) => [k.type, k.items.length, k.wanted])).toEqual([
      ["books", 2, true],
      ["form", 1, false],
    ]);
  });

  it("makes a type with their addresses, fields, groups, categories and comments", async () => {
    const old = await readWordPress(broker, owner, [all()], online);
    const fields = new Map(fieldsOf(old).fields.map((f) => [f.key, { add: f.field }]));
    const report = await bring([all()], { types, fields });
    expect(report.others).toEqual({ books: { created: 2, alreadyImported: 0, failed: 0 } });
    expect(report.notes.join()).toContain("1 of “Form” stayed behind");
    const emma = broker.resolvePath(owner, "/library/emma");
    if (emma.kind !== "document") throw new Error("It isn't there");
    const { data } = emma.doc;
    expect(data).toMatchObject({ pages: 474, categories: [expect.any(String)] });
    expect(data.publishedAt).toBeTruthy();
    expect(broker.types.books?.fields.genre).toMatchObject({
      kind: "choice",
      many: true,
      choices: { Novel: "Novel", "Classic & old": "Classic & old" },
    });
    expect(data.genre).toEqual(["Novel", "Classic & old"]);
    expect(find("Post")?.data.read_next).toBe(emma.doc.id);
    expect(report.counts.comments.created).toBe(1);
    expect(drafts("books").find((d) => d.data.title === "Persuasion")?.status).toBe("draft");

    // Again, it finds the type it made.
    const again = await bring([all()], { types });
    expect(again.others.books).toMatchObject({ created: 0, alreadyImported: 2 });
    expect(drafts("books")).toHaveLength(2);
  });

  it("makes what they were sorted by content of its own, which they link to", async () => {
    const term = (slug: string, name: string, about: string) =>
      `<wp:term><wp:term_id>9</wp:term_id><wp:term_taxonomy>genre</wp:term_taxonomy><wp:term_slug>${slug}</wp:term_slug><wp:term_name>${cdata(name)}</wp:term_name><wp:term_description>${cdata(about)}</wp:term_description></wp:term>`;
    const sorted = (slug: string, name: string) =>
      `<category domain="genre" nicename="${slug}">${cdata(name)}</category>`;
    const old = () =>
      file(
        [
          item(1, {
            title: "Both",
            more: sorted("novel", "Novel") + sorted("old", "Old &amp; good"),
          }),
          item(2, { title: "None" }),
        ],
        { header: term("novel", "Novel", "A long story.") + term("poem", "Poem", "") },
      );
    const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const fetcher: Fetcher = async (url) => {
      const bytes = url.endsWith("/taxonomies/genre")
        ? json({ rest_base: "genres" })
        : url.includes("/genres?")
          ? json(["novel", "old"].map((slug) => ({ slug, link: `${site}/kind/${slug}/` })))
          : undefined;
      return { url, status: bytes ? 200 : 404, headers: new Headers(), bytes: bytes ?? png };
    };
    const fields = new Map<string, FieldChoice>([["genre", { link: { add: "Genre" } }]]);
    const report = await bring([old()], { fields, fetcher });
    expect(report.others.genres).toEqual({ created: 3, alreadyImported: 0, failed: 0 });
    const novel = broker.resolvePath(owner, "/kind/novel");
    if (novel.kind !== "document") throw new Error("It isn't there");
    expect(novel.doc.data).toMatchObject({ title: "Novel", excerpt: "A long story." });
    const both = find("Both")?.data.genre;
    expect(both).toHaveLength(2);
    expect((both as string[])[0]).toBe(novel.doc.id);
    expect(find("None")?.data.genre ?? null).toBeNull();
    expect(broker.types.posts?.fields.genre).toMatchObject({ to: "genres", many: true });
    expect(drafts("genres").map((d) => d.data.title)).toContain("Old & good");

    // Again, also into the field it made, and without the old site.
    for (const choice of [{ link: { add: "Genre" } }, { into: "genre" }]) {
      const again = await bring([old()], {
        fields: new Map([["genre", choice]]),
        fetcher: offline,
      });
      expect(again.others.genres).toEqual({ created: 0, alreadyImported: 3, failed: 0 });
      expect(again.notes.join()).toContain("didn't say where the pages of “Genre” were");
    }
    expect(broker.fields.find(owner)).toHaveLength(1);
  });

  it("puts what a type has no excerpt or text for where you say, or in a new field", async () => {
    const term = `<wp:term><wp:term_taxonomy>genre</wp:term_taxonomy><wp:term_slug>novel</wp:term_slug><wp:term_name>Novel</wp:term_name><wp:term_description>${cdata("A long\n\nstory.")}</wp:term_description></wp:term>`;
    const bare = (more = {}) => ({
      title: f.text({ required: true }),
      slug: f.slug({ from: "title", unique: true, required: true }),
      ...more,
    });
    broker.pluginKinds.set({
      shop_genre: type.collection({
        route: "/genres/:slug",
        titleField: "title",
        fields: bare({ about: f.text({ multiline: true }) }),
      }),
      shop_book: type.collection({ route: "/shop/:slug", titleField: "title", fields: bare() }),
    });
    const old = file(
      [
        item(1, { more: `<category domain="genre" nicename="novel">Novel</category>` }),
        item(20, { type: "books", title: "Emma", content: "Clever.", order: 2 }),
        item(21, { type: "books", title: "Persuasion", order: 1 }),
      ],
      { header: term },
    );
    const { fields: found } = fieldsOf(await readWordPress(broker, owner, [old], online));
    const order = found.find((f) => f.key === "menu_order");
    expect(order).toMatchObject({ wanted: true, field: { label: "Order", kind: "number" } });
    const report = await bring([old], {
      types: new Map([["books", { into: "shop_book" }]]),
      fields: new Map<string, FieldChoice>([
        ["genre", { link: { into: "shop_genre" }, about: "about" }],
        ["menu_order", { add: f.number({ label: "Order" }) }],
      ]),
    });
    expect(drafts("shop_genre")[0]?.data.about).toBe("A long\n\nstory.");
    const emma = drafts("shop_book").find((d) => d.data.title === "Emma");
    expect(JSON.stringify(emma?.data.body)).toContain("Clever.");
    expect(emma?.data.menu_order).toBe(2);
    expect(report.notes.join()).toContain("a new field: “Text”");
  });

  it("keeps the order someone gave all posts there, and one chosen here", async () => {
    const post = (id: number, order: number, date: string) =>
      item(id, { title: `Post ${id}`, name: `post-${id}`, order, date });
    const old = file([
      post(1, 2, "2024-01-01 00:00:00"),
      post(2, 1, "2024-01-02 00:00:00"),
      post(3, 0, "2024-01-03 00:00:00"),
      post(4, 0, "2024-01-04 00:00:00"),
    ]);
    await bring([old]);
    const listed = () =>
      broker.find(owner, "posts", { sort: { order: 1 } }).map((d) => d.data.title);
    expect(listed()).toEqual(["Post 4", "Post 3", "Post 2", "Post 1"]);

    const site = broker.find(owner, "branding", { limit: 1 })[0];
    if (!site) throw new Error("No settings");
    const mine = [...(site.data.orders as { posts: string[] }).posts].reverse();
    broker.updateDraft(
      owner,
      site.id,
      { orders: { posts: mine } },
      { baseVersionId: site.versionId },
    );
    broker.publish(owner, site.id);
    await bring([old]);
    expect(listed()).toEqual(["Post 1", "Post 2", "Post 3", "Post 4"]);
  });

  it("keeps when each was last changed there", async () => {
    const more = "<wp:post_modified_gmt><![CDATA[2025-05-06 12:30:00]]></wp:post_modified_gmt>";
    await bring([file([item(1, { title: "Changed", more }), item(2, { title: "Never" })])]);
    expect(find("Changed")?.editedAt).toBe("2025-05-06T12:30:00.000Z");
    expect(find("Never")?.editedAt.startsWith("2024")).toBe(false);
  });

  it("leaves posts by date when nobody put them in order there", async () => {
    await bring([file([item(1), item(2)])]);
    const site = broker.find(owner, "branding", { limit: 1 })[0];
    expect(site?.data.orders ?? null).toBeNull();
  });

  it("makes a field's choices content too, whatever alphabet they're in", async () => {
    const meta = `<wp:postmeta><wp:meta_key>mood</wp:meta_key><wp:meta_value>うれしい</wp:meta_value></wp:postmeta>`;
    const old = await readWordPress(broker, owner, [file([item(1, { more: meta })])], offline);
    const [found] = fieldsOf(old).fields;
    if (!found) throw new Error("It wasn't found");
    const field = { ...f.choice(["うれしい", "かなしい"]), label: "Mood" };
    const items = optionsOf(old, { ...found, field });
    expect(items?.map(({ id, slug }) => [id, slug])).toEqual([
      ["うれしい", "item"],
      ["かなしい", "item-2"],
    ]);
  });

  it("can put them with the posts, and says so when nobody chose", async () => {
    const report = await bring([all()], { types: new Map([["books", { into: "posts" }]]) });
    expect(report.others).toEqual({});
    expect(report.counts.posts.created).toBe(3);
    expect(find("Emma")).toBeTruthy();
    expect((await bring([all()])).notes.join()).toContain("The old site also had 2 of “Books”");
  });
});

it("adds old hearts to what visitors press, and only the difference the next time", async () => {
  const broker = new Broker({ db: openDatabase(":memory:") });
  const plugin: Principal = {
    id: "plugin:reactions",
    kind: "plugin",
    name: "reactions",
    roles: [],
  };
  const bring = async (hearts: string) => {
    const old = [
      file([
        item(1, { title: "Soup", more: meta("_hearts", hearts) }),
        item(2, { title: "Bread", more: meta("_hearts", "0") }),
      ]),
    ];
    const report = await importWordPress(broker, owner, old, {
      publish: true,
      images: false,
      fields: new Map([["_hearts", { event: { plugin: "reactions", name: "hearts" } }]]),
    });
    expect(report.notes.join(" ")).toContain(`came over: ${hearts} on one item`);
    return broker.insights
      .forOwner(owner, { plugin: "reactions", name: "hearts" }, 5)
      .map((page) => [page.title, page.total]);
  };
  expect(await bring("12")).toEqual([["Soup", 12]]);
  const soup =
    broker.insights.forOwner(owner, { plugin: "reactions", name: "hearts" }, 1)[0]?.id ?? "";
  broker.insights.record(
    plugin,
    "hearts",
    { documentId: soup, choice: "", value: 1, details: {} },
    { browser: "a visitor here" },
  );
  expect(await bring("15")).toEqual([["Soup", 16]]);
});
