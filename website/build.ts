// Builds ContentFlurry's own website: loads the Markdown guides in content/guides into a fresh
// site and exports it as plain files. Run with `pnpm website:build`; output goes to website/dist.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import { exportSite } from "@contentflurry/cli";
import {
  createLogger,
  errorCodes,
  markdownToDoc,
  readEnv,
  statusMessages,
} from "@contentflurry/core";
import { createSite } from "@contentflurry/server";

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

const site = await createSite(here, env, log);
const owner = site.broker.principal(ownerPrincipal);
const publish = (type: string, data: Record<string, unknown>) =>
  site.broker.publish(owner, site.broker.createDraft(owner, type, data).id);

publish("site", {
  title: "ContentFlurry",
  tagline: "the better, more secure WordPress alternative, built on Node.js",
  timezone: "UTC",
});

// The admin with a made-up blog in it (the seed site from scripts/compare-wordpress), shown at
// the top of the home page.
const hero = site.broker.images.create(owner, {
  bytes: readFileSync(join(here, "content", "admin-posts.png")),
  filename: "admin-posts.png",
  alt: "The ContentFlurry admin showing a list of 500 posts, with search, filters by category and tag, and a New post button.",
});
publish("design", { themeSettings: { website: { hero: hero.id } } });

publish("pages", {
  title: "Guides",
  slug: "guides",
  searchDescription: "Every ContentFlurry guide, by section.",
});

// Pages such as /bloggers, from content/pages/<slug>.md.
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

const dir = join(here, "content", "guides");
for (const file of readdirSync(dir)
  .filter((f) => f.endsWith(".md"))
  .sort()) {
  const { meta, body } = frontMatter(file, readFileSync(join(dir, file), "utf8"));
  publish("guides", {
    title: meta.title,
    slug: file.replace(/^\d+[a-z]?-/, "").replace(/\.md$/, ""),
    summary: meta.summary,
    section: meta.section,
    order: Number(meta.order),
    body: markdownToDoc(body),
  });
}

// The error reference, made from the codes themselves so it can't fall out of date. Error
// responses link here from their `type`.
const fill = (t: string) => t.replace(/\{(\w+)\}/g, "…");
publish("guides", {
  title: "Error codes",
  slug: "error-codes",
  summary: "Every error ContentFlurry can show, what it means and how to fix it.",
  section: "Reference",
  order: 99,
  body: markdownToDoc(
    [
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
  ),
});

const report = await exportSite(here, join(here, "dist"), publicUrl, env, log);
copyFileSync(join(here, "favicon.svg"), join(report.outDir, "favicon.svg"));
rmSync(dataDir, { recursive: true, force: true });
process.stdout.write(`Built ${report.pages} pages and ${report.files} files in ${report.outDir}\n`);
