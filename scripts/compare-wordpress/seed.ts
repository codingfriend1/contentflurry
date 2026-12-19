// Writes a WordPress export file for a made-up blog: 500 posts, 1,245 comments, 12 categories,
// 40 tags and 5 pages. Both sites in the comparison import this same file, so they hold the same
// content. The words come from a seeded generator, so every run writes the same file.
//
//   node scripts/compare-wordpress/seed.ts [out.xml]

import { writeFileSync } from "node:fs";

const out = process.argv[2] ?? "seed.xml";
const site = "https://seed.example";
const posts = 500;
const comments = 1245;

// Mulberry32: small and seedable, so the file is the same on every machine.
let state = 20261219;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));

const words =
  "garden morning light river stone bread coffee table window letter quiet season harvest kitchen road music market story winter summer field orchard paper candle porch neighbor friend journey simple careful honest small bright patient slow warm open kind steady gentle".split(
    " ",
  );
const sentence = () => {
  const s = Array.from({ length: between(8, 18) }, () => pick(words)).join(" ");
  return `${s[0]?.toUpperCase()}${s.slice(1)}.`;
};
const paragraph = () => Array.from({ length: between(3, 6) }, sentence).join(" ");
const starts = [
  "Notes on the",
  "A quiet",
  "What I learned from the",
  "Ten years of the",
  "Letters about the",
  "Why we love the",
  "The simple",
  "Making the",
  "A short guide to the",
  "Remembering the",
  "Coming home to the",
  "Everything about the",
];
const kinds = [
  "winter",
  "summer",
  "morning",
  "small",
  "slow",
  "bright",
  "honest",
  "patient",
  "old",
  "open",
  "gentle",
  "warm",
];
const things = [
  "garden",
  "orchard",
  "kitchen table",
  "river road",
  "harvest",
  "market",
  "bread",
  "porch",
  "letter",
  "candle",
  "neighbor",
  "field",
  "window",
  "journey",
  "season",
  "coffee",
];
const title = () => `${pick(starts)} ${pick(kinds)} ${pick(things)}`;
const heading = () => `${pick(kinds)} ${pick(things)}`.replace(/^./, (c) => c.toUpperCase());
const slugify = (text: string, id: number) =>
  `${text.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id}`;
const body = () => {
  const parts: string[] = [];
  for (let section = 0; section < between(2, 4); section++) {
    parts.push(`<h2>${heading()}</h2>`);
    for (let p = 0; p < between(2, 4); p++) parts.push(`<p>${paragraph()}</p>`);
    if (random() < 0.4)
      parts.push(`<ul>${Array.from({ length: 4 }, () => `<li>${sentence()}</li>`).join("")}</ul>`);
    if (random() < 0.2) parts.push(`<blockquote><p>${sentence()}</p></blockquote>`);
  }
  return parts.join("\n");
};

const cdata = (text: string) => `<![CDATA[${text.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
const date = (day: number) => {
  const d = new Date(Date.UTC(2020, 0, 1) + day * 86400000 + between(6, 20) * 3600000);
  return d.toISOString().slice(0, 19).replace("T", " ");
};

const categories = [
  "Garden",
  "Kitchen",
  "Travel",
  "Music",
  "Seasons",
  "Home",
  "Books",
  "Neighbors",
  "Craft",
  "Family",
  "Work",
  "Notes",
].map((name, i) => ({ id: 1000 + i, name }));
const tags = Array.from({ length: 40 }, (_, i) => ({
  id: 2000 + i,
  name: `${kinds[i % 12]} ${things[i % 16]}`,
}));
const terms = [
  ...categories.map(
    (c) =>
      `<wp:category><wp:term_id>${c.id}</wp:term_id><wp:category_nicename>${cdata(slugify(c.name, c.id))}</wp:category_nicename><wp:category_parent>${cdata("")}</wp:category_parent><wp:cat_name>${cdata(c.name)}</wp:cat_name></wp:category>`,
  ),
  ...tags.map(
    (t) =>
      `<wp:tag><wp:term_id>${t.id}</wp:term_id><wp:tag_slug>${cdata(slugify(t.name, t.id))}</wp:tag_slug><wp:tag_name>${cdata(t.name)}</wp:tag_name></wp:tag>`,
  ),
];

// Spread the comments unevenly, as on a real blog: most posts get a few, some get many.
const perPost = new Array<number>(posts).fill(0);
for (let c = 0; c < comments; c++) {
  const at = Math.floor(random() ** 2 * posts);
  perPost[at] = (perPost[at] ?? 0) + 1;
}

let commentId = 1;
const comment = (day: number, parent: number) => {
  const id = commentId++;
  return {
    id,
    xml: `<wp:comment><wp:comment_id>${id}</wp:comment_id><wp:comment_author>${cdata(`Reader ${id}`)}</wp:comment_author><wp:comment_author_email>${cdata(`reader${id}@seed.example`)}</wp:comment_author_email><wp:comment_date>${cdata(date(day + 1))}</wp:comment_date><wp:comment_date_gmt>${cdata(date(day + 1))}</wp:comment_date_gmt><wp:comment_content>${cdata(paragraph())}</wp:comment_content><wp:comment_approved>${cdata("1")}</wp:comment_approved><wp:comment_type>${cdata("comment")}</wp:comment_type><wp:comment_parent>${parent}</wp:comment_parent><wp:comment_user_id>0</wp:comment_user_id></wp:comment>`,
  };
};

const item = (id: number, type: "post" | "page", day: number, more = "") => {
  const name = title();
  const slug = slugify(name, id);
  return `<item><title>${cdata(name)}</title><link>${site}/${slug}/</link><dc:creator>${cdata("author")}</dc:creator><guid isPermaLink="false">${site}/?p=${id}</guid><description></description><content:encoded>${cdata(body())}</content:encoded><excerpt:encoded>${cdata("")}</excerpt:encoded><wp:post_id>${id}</wp:post_id><wp:post_date>${cdata(date(day))}</wp:post_date><wp:post_date_gmt>${cdata(date(day))}</wp:post_date_gmt><wp:comment_status>${cdata("open")}</wp:comment_status><wp:post_name>${cdata(slug)}</wp:post_name><wp:status>${cdata("publish")}</wp:status><wp:post_parent>0</wp:post_parent><wp:menu_order>0</wp:menu_order><wp:post_type>${cdata(type)}</wp:post_type><wp:post_password>${cdata("")}</wp:post_password>${more}</item>`;
};

const items: string[] = [];
for (let p = 0; p < 5; p++) items.push(item(10 + p, "page", p));
for (let p = 0; p < posts; p++) {
  const day = p * 4;
  const term = (domain: string, t: { id: number; name: string }) =>
    `<category domain="${domain}" nicename="${slugify(t.name, t.id)}">${cdata(t.name)}</category>`;
  const filedTags = [...new Set(Array.from({ length: between(1, 4) }, () => pick(tags)))];
  const links = [term("category", pick(categories)), ...filedTags.map((t) => term("post_tag", t))];
  const thread: number[] = [];
  const replies = Array.from({ length: perPost[p] ?? 0 }, () => {
    const c = comment(day, thread.length && random() < 0.3 ? pick(thread) : 0);
    thread.push(c.id);
    return c.xml;
  });
  items.push(item(100 + p, "post", day, links.join("") + replies.join("")));
}

writeFileSync(
  out,
  `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wfw="http://wellformedweb.org/CommentAPI/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel>
<title>Seed Journal</title><link>${site}</link><description>A made-up blog for speed tests</description><language>en-US</language>
<wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${site}</wp:base_site_url><wp:base_blog_url>${site}</wp:base_blog_url>
<wp:author><wp:author_id>1</wp:author_id><wp:author_login>${cdata("author")}</wp:author_login><wp:author_email>${cdata("author@seed.example")}</wp:author_email><wp:author_display_name>${cdata("Seed Author")}</wp:author_display_name></wp:author>
${terms.join("\n")}
${items.join("\n")}
</channel></rss>
`,
);
process.stdout.write(`Wrote ${out}: ${posts} posts, ${commentId - 1} comments, 5 pages\n`);
