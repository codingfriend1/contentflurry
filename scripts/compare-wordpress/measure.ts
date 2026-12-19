// Measures two copies of the seed site, one in WordPress and one in ContentFlurry, and prints a
// Markdown table. Start both first (see README.md), with ContentFlurry freshly started so nothing
// is cached yet.
//
//   node scripts/compare-wordpress/measure.ts <seed.xml> <wordpress-url> <contentflurry-url>

import { readFileSync } from "node:fs";

const [seedFile, wpUrl, cfUrl] = process.argv.slice(2);
if (!seedFile || !wpUrl || !cfUrl) {
  process.stderr.write("Usage: measure.ts <seed.xml> <wordpress-url> <contentflurry-url>\n");
  process.exit(1);
}

// Which pages to open, read from the seed file so both sites are asked for the same ones.
const seed = readFileSync(seedFile, "utf8");
const items = [...seed.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1] as string);
const posts = items
  .filter((i) => i.includes("<wp:post_type><![CDATA[post]]>"))
  .map((i) => ({
    slug: /<wp:post_name><!\[CDATA\[(.*?)\]\]>/.exec(i)?.[1] as string,
    comments: i.split("<wp:comment>").length - 1,
  }));
const busiest = [...posts].sort((a, b) => b.comments - a.comments)[0];
const category = /<wp:category_nicename><!\[CDATA\[(.*?)\]\]>/.exec(seed)?.[1];
const fresh = posts.slice(0, 30).map((p) => p.slug);

// WordPress addresses end in a slash and ContentFlurry's don't; each redirects the other way.
const sites = [
  { name: "WordPress", base: wpUrl, path: (p: string) => (p === "/" ? p : `${p}/`) },
  { name: "ContentFlurry", base: cfUrl, path: (p: string) => p },
];
const pages = {
  home: "/",
  article: `/${busiest?.slug}`,
  category: `/category/${category}`,
};

const time = async (url: string) => {
  const start = performance.now();
  const response = await fetch(url, { redirect: "manual" });
  const body = await response.arrayBuffer();
  if (response.status !== 200) throw new Error(`${url} answered ${response.status}`);
  return { ms: performance.now() - start, bytes: body.byteLength };
};
const median = (list: number[]) =>
  [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const p95 = (list: number[]) =>
  [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.95)] ?? 0;

// Many requests at once for a while, to see how many pages a second one core can serve.
const throughput = async (url: string, seconds = 10, connections = 10) => {
  const end = performance.now() + seconds * 1000;
  let done = 0;
  await Promise.all(
    Array.from({ length: connections }, async () => {
      while (performance.now() < end) {
        await time(url);
        done++;
      }
    }),
  );
  return done / seconds;
};

const rows: string[][] = [];
const add = (what: string, values: string[]) => rows.push([what, ...values]);
const results: Record<string, Record<string, number>> = {};

for (const site of sites) {
  const r: Record<string, number> = {};
  const at = (p: string) => `${site.base}${site.path(p)}`;
  // The first view of an article nobody has opened yet: ContentFlurry has to draw it.
  const first: number[] = [];
  for (const slug of fresh) first.push((await time(at(`/${slug}`))).ms);
  r.firstView = median(first);
  for (const [name, p] of Object.entries(pages)) {
    await time(at(p));
    const runs: number[] = [];
    for (let i = 0; i < 100; i++) runs.push((await time(at(p))).ms);
    r[`${name}Median`] = median(runs);
    r[`${name}P95`] = p95(runs);
    r[`${name}Html`] = (await time(at(p))).bytes;
  }
  r.perSecond = await throughput(at(pages.article));
  results[site.name] = r;
}

const ms = (n = 0) => (n < 10 ? `${n.toFixed(1)} ms` : `${Math.round(n)} ms`);
const kb = (n = 0) => `${Math.round(n / 1024)} KB`;
const both = (key: string, format: (n?: number) => string) =>
  sites.map((s) => format(results[s.name]?.[key]));
add("First view of an article", both("firstView", ms));
for (const name of Object.keys(pages)) {
  add(`${name[0]?.toUpperCase()}${name.slice(1)}, typical (median)`, both(`${name}Median`, ms));
  add(`${name[0]?.toUpperCase()}${name.slice(1)}, slowest 5%`, both(`${name}P95`, ms));
}
add(
  "Article pages per second, 10 at once",
  both("perSecond", (n = 0) => `${Math.round(n)}`),
);
add("Article HTML", both("articleHtml", kb));

process.stdout.write(
  [
    `Article with the most comments: ${busiest?.slug} (${busiest?.comments} comments)`,
    "",
    `| | ${sites.map((s) => s.name).join(" | ")} |`,
    `| --- | ${sites.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
    "",
    JSON.stringify(results),
    "",
  ].join("\n"),
);
