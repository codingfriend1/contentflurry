// Builds ContentFlurry's own website: loads the Markdown in content into a fresh site and exports it
// as plain files. Run with `pnpm website:build`; output goes to website/dist.
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import { exportSite } from "@contentflurry/cli";
import { createLogger, errorCodes, readEnv } from "@contentflurry/core";
import { statusMessages } from "@contentflurry/errors";
import { createSite } from "@contentflurry/server";
import { markdownToDoc } from "@contentflurry/text";
import { apiPage, exampleApi } from "./api-page.ts";
import { searchEntries } from "./search-entries.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
// The real address unless told otherwise, so a build for publishing can't carry a local one into
// the sitemap and page tags.
const publicUrl = process.env.CONTENTFLURRY_PUBLIC_URL ?? "https://contentflurry.com";
const dataDir = mkdtempSync(join(tmpdir(), "cf-website-"));
const env = readEnv({ ...process.env, CONTENTFLURRY_DATA_DIR: dataDir });
const log = createLogger({ level: "warn" });

/** A Markdown file's front matter block, as plain key: value lines, and the text after it. */
function frontMatter(file: string, text: string) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`${file} needs a front matter block`);
  const meta = Object.fromEntries(
    (match[1] as string).split("\n").map((line) => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  return { meta, body: match[2] as string };
}

interface Article {
  type: "guides" | "docs";
  title: string;
  slug: string;
  summary: string;
  section: string;
  order: number;
  text: string;
}
const articles = (["guides", "docs"] as const).flatMap((type): Article[] =>
  readdirSync(join(here, "content", type))
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => {
      const { meta, body } = frontMatter(
        file,
        readFileSync(join(here, "content", type, file), "utf8"),
      );
      const { title = "", summary = "", section = "", order } = meta;
      const slug = file.replace(/^\d+[a-z]?-/, "").replace(/\.md$/, "");
      return { type, title, slug, summary, section, order: Number(order), text: body };
    }),
);

const api = await exampleApi();
articles.push({
  type: "docs",
  title: "Web API reference",
  slug: "web-api-reference",
  summary:
    "Every request, what it takes and what it answers. New to it? Start with “Use the web API”.",
  section: "Reference",
  order: 93,
  text: apiPage(api),
});

// The error reference, made from the codes themselves so it can't fall out of date. Error
// responses link here from their `type`.
const fill = (t: string) => t.replace(/\{(\w+)\}/g, "…");
articles.push({
  type: "guides",
  title: "Error codes",
  slug: "error-codes",
  summary: "Every error ContentFlurry can show, what it means and how to fix it.",
  section: "Reference",
  order: 99,
  text: [
    "Every error ContentFlurry shows has a code, a plain message and a fix. Errors from the server use the IETF standard format for HTTP API errors, Problem Details (RFC 9457), with `code`, `fix` and, for unexpected errors, a `reference` that matches a line in the server log.",
    "## Status codes",
    ...Object.entries(statusMessages).map(
      ([status, m]) => `**${status}: ${m.title}.** ${m.detail}`,
    ),
    "## Error codes",
    ...Object.entries(errorCodes).map(
      ([code, e]) => `### ${code}\n\n${fill(e.message)}\n\n**Fix:** ${fill(e.fix)}`,
    ),
  ].join("\n\n"),
});

const site = await createSite(here, env, log);
const owner = site.broker.principal(ownerPrincipal);
const publish = (type: string, data: Record<string, unknown>) =>
  site.broker.publish(owner, site.broker.createDraft(owner, type, data).id);

publish("branding", {
  title: "ContentFlurry",
  tagline: "a WordPress alternative built with security in mind, on Node.js",
  timezone: "UTC",
});

// The pictures on the home page. Everything in them is made up.
const picture = (filename: string, alt: string) =>
  site.broker.images.create(owner, {
    bytes: readFileSync(join(here, "content", "images", filename)),
    filename,
    alt,
  }).id;
publish("design", {
  themeSettings: {
    website: {
      site: picture(
        "your-site.png",
        "A blog about a vegetable garden, with a drawing for each post.",
      ),
      editor: picture(
        "write-a-post.png",
        "The editor with a post about planting garlic, and buttons to preview, save and update it.",
      ),
      posts: picture(
        "admin-posts.png",
        "The posts of a garden blog in the admin, with search and filters by category and tag.",
      ),
    },
  },
});

publish("pages", {
  title: "Guides",
  slug: "guides",
  searchDescription: "Every ContentFlurry guide, by section.",
});

// Pages such as /disclaimer, from content/pages/<slug>.md.
const pagesDir = join(here, "content", "pages");
for (const file of readdirSync(pagesDir).filter((f) => f.endsWith(".md"))) {
  const { meta, body } = frontMatter(file, readFileSync(join(pagesDir, file), "utf8"));
  publish("pages", {
    title: meta.title,
    slug: file.replace(/\.md$/, ""),
    searchDescription: meta.summary,
    body: markdownToDoc(body),
  });
}

/** The pictures in content/images that a text shows, as images of the site. */
const withImages = (text: string) =>
  text.replace(
    /!\[([^\]]*)\]\(\.\.\/images\/([\w-]+\.png)\)/g,
    (_, alt: string, filename: string) => {
      const bytes = readFileSync(join(here, "content", "images", filename));
      return `![${alt}](${site.broker.images.create(owner, { bytes, filename, alt }).url})`;
    },
  );

for (const { type, text, ...article } of articles)
  publish(type, { ...article, body: markdownToDoc(withImages(text)) });

// News, from content/news/<date>-<slug>.md, as the site's posts under /news. The page at /news lists them.
site.broker.addresses.update(owner, { posts: "news" });
publish("pages", {
  title: "News",
  slug: "news",
  searchDescription: "What's new in ContentFlurry.",
});
const newsDir = join(here, "content", "news");
for (const file of readdirSync(newsDir).filter((f) => f.endsWith(".md"))) {
  const { meta, body } = frontMatter(file, readFileSync(join(newsDir, file), "utf8"));
  publish("posts", {
    title: meta.title,
    slug: file.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/\.md$/, ""),
    excerpt: meta.summary,
    publishedAt: `${meta.date}T12:00:00.000Z`,
    body: markdownToDoc(withImages(body)),
  });
}

// Where the docs were before they had a place of their own. Sites people run link to these.
for (const [from, to] of Object.entries({
  "build-a-theme": "first-theme",
  "build-a-plugin": "first-plugin",
  "web-api": "web-api",
  webhooks: "webhooks",
}))
  site.broker.redirects.save(owner, `/guides/${from}`, `/docs/${to}`);
site.broker.redirects.save(owner, "/docs/votes-and-polls", "/docs/count-what-people-do");
site.broker.redirects.save(owner, "/bloggers", "/guides/use-cases");
site.broker.redirects.save(owner, "/developers", "/docs");

const report = await exportSite(here, join(here, "dist"), publicUrl, env, log);
copyFileSync(join(here, "favicon.svg"), join(report.outDir, "favicon.svg"));
// Where to report a security problem (RFC 9116), for someone who finds one on this site rather than
// in the repository. It runs out a year after each build, so it never points somewhere stale.
mkdirSync(join(report.outDir, ".well-known"), { recursive: true });
writeFileSync(
  join(report.outDir, ".well-known", "security.txt"),
  [
    "Contact: https://github.com/codingfriend1/contentflurry/security/advisories/new",
    `Expires: ${new Date(Date.now() + 365 * 86_400_000).toISOString()}`,
    "Policy: https://github.com/codingfriend1/contentflurry/security/policy",
    "Preferred-Languages: en",
    `Canonical: ${publicUrl}/.well-known/security.txt`,
    "",
  ].join("\n"),
);
// The video on the home page, as it is: it's no image of the site, so the library doesn't keep it.
mkdirSync(join(report.outDir, "video"), { recursive: true });
for (const file of readdirSync(join(here, "content", "video")))
  copyFileSync(join(here, "content", "video", file), join(report.outDir, "video", file));

// A theme can't put a script on a page, and this website's theme is no exception. Its one script is
// added to the finished files instead, and they're told to allow scripts from this address.
const script = readFileSync(join(here, "site.js"));
writeFileSync(join(report.outDir, "site.js"), script);
writeFileSync(join(report.outDir, "search.json"), JSON.stringify(articles.flatMap(searchEntries)));
const version = createHash("sha256").update(script).digest("hex").slice(0, 12);
const change = (file: string, from: string, to: string) => {
  const text = readFileSync(file, "utf8");
  if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
};
for (const file of readdirSync(report.outDir, { recursive: true, encoding: "utf8" }))
  if (file.endsWith(".html"))
    change(
      join(report.outDir, file),
      "</title>",
      `</title><script src="/site.js?v=${version}"></script>`,
    );
for (const file of [".htaccess", "_headers"])
  change(join(report.outDir, file), "script-src ", "script-src 'self' ");

// The extension for the Claude app, to download. `pnpm website:release` makes it first.
const extension = join(here, "..", "dist", "contentflurry.mcpb");
if (existsSync(extension)) {
  mkdirSync(join(report.outDir, "downloads"), { recursive: true });
  copyFileSync(extension, join(report.outDir, "downloads", "contentflurry.mcpb"));
} else
  process.stdout.write("No Claude extension to download: run `pnpm website:release` for it.\n");

// Every page as Markdown too, for AI agents and other tools: beside the page, listed in llms.txt, and
// all in one file. Links lead to the Markdown of a page, and pictures are left as their description.
const markdown = articles
  .toSorted((a, b) => (a.type === b.type ? a.order - b.order : a.type === "docs" ? -1 : 1))
  .map(({ type, slug, title, summary, text }) => ({
    type,
    title,
    summary,
    url: `${publicUrl}/${type}/${slug}.md`,
    text: `# ${title}\n\n> ${summary}\n\n${text
      .replace(/!\[([^\]]*)\]\(\.\.\/images\/[^)]*\)/g, "(Picture: $1)")
      .replace(/\]\(\/(guides|docs)\/([\w-]+)/g, `](${publicUrl}/$1/$2.md`)
      .replace(/\]\(\/(?=docs|guides|openapi)/g, `](${publicUrl}/`)
      .trim()}\n`,
  }));
for (const { url, text } of markdown)
  writeFileSync(join(report.outDir, new URL(url).pathname), text);
const index = (type: Article["type"]) =>
  markdown
    .filter((page) => page.type === type)
    .map(({ title, url, summary }) => `- [${title}](${url}): ${summary}`)
    .join("\n");
writeFileSync(
  join(report.outDir, "llms.txt"),
  `# ContentFlurry

> An open-source publishing system made to be built and run with AI: a WordPress alternative on Node.js and SQLite, with sandboxed plugins and themes.

Building a site for someone? Read ${publicUrl}/docs/for-ai-agents.md first. ${publicUrl}/llms-full.txt has every page below in one file.

## Docs: themes, plugins and the web API

${index("docs")}

## Guides: using and hosting a site

${index("guides")}

## More

- [Web API in OpenAPI 3.1](${publicUrl}/openapi.json): for a small example site
- [Source](https://github.com/codingfriend1/contentflurry): with the built-in themes and plugins to copy
`,
);
writeFileSync(
  join(report.outDir, "llms-full.txt"),
  markdown.map(({ url, text }) => `<!-- ${url} -->\n${text}`).join("\n\n"),
);

// The example API, for tools. Those that run in a browser read it from their own website.
writeFileSync(join(report.outDir, "openapi.json"), `${JSON.stringify(api, null, 2)}\n`);
appendFileSync(
  join(report.outDir, "_headers"),
  "\n/openapi.json\n  Access-Control-Allow-Origin: *\n/*.md\n  Content-Type: text/plain; charset=utf-8\n/*.txt\n  Content-Type: text/plain; charset=utf-8\n",
);
appendFileSync(
  join(report.outDir, ".htaccess"),
  '\n<IfModule mod_headers.c>\n  Header always set Strict-Transport-Security "max-age=31536000"\n  <FilesMatch "\\.(md|txt)$">\n    Header set Content-Type "text/plain; charset=utf-8"\n  </FilesMatch>\n  <Files "contentflurry.mcpb">\n    Header set Content-Type "application/octet-stream"\n    Header set Content-Disposition "attachment"\n  </Files>\n  <Files "openapi.json">\n    Header set Access-Control-Allow-Origin "*"\n  </Files>\n</IfModule>\n',
);
rmSync(dataDir, { recursive: true, force: true });
process.stdout.write(`Built ${report.pages} pages and ${report.files} files in ${report.outDir}\n`);
