import { blockHtml, htmlToText } from "@contentflurry/core";

// Head tags, feeds and the sitemap. Core makes these for every theme, so a site doesn't lose its
// search ranking or subscribers because a theme forgot them.

/** Where the site's address goes in output; the server fills it in, since a render doesn't know it. */
export const originMarker = "__CF_ORIGIN__";

export const escapeXml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/** The text of a rich text value (ProseMirror JSON), for descriptions and feeds. */
export function plainText(value: unknown, max = 300): string {
  const parts: string[] = [];
  let length = 0;
  const walk = (node: unknown) => {
    if (length > max || !node || typeof node !== "object") return;
    const n = node as {
      type?: string;
      text?: string;
      content?: unknown[];
      attrs?: { html?: unknown };
    };
    if (n.type === "footnote") return;
    if (n.type === "legacyHtml") {
      const text = `${htmlToText(blockHtml(n))} `;
      parts.push(text);
      length += text.length;
      return;
    }
    if (typeof n.text === "string") {
      parts.push(n.text);
      length += n.text.length;
    }
    if (Array.isArray(n.content)) {
      for (const child of n.content) walk(child);
      if (n.type === "paragraph" || n.type === "heading" || n.type === "button") parts.push(" ");
    }
  };
  if (typeof value === "string") parts.push(value);
  else walk(value);
  const text = parts.join("").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : text;
}

export interface PageMeta {
  title: string;
  siteTitle: string;
  url: string;
  description: string;
  image?: { url: string; alt: string; width?: number | null; height?: number | null } | null;
  article?: { publishedAt?: string | null; updatedAt: string; author?: string | null } | null;
  /** The pages above this one, from the home page, such as Home → a category → this article. */
  trail?: { title: string; url: string }[];
  /** The home page tells search engines where the site's search is. */
  home?: boolean;
  /** A title the owner wrote for search engines, in place of the one the theme makes. */
  ownTitle?: string | null;
  icon?: string | null;
  /** Ask search engines not to list the page. */
  hidden?: boolean;
  /** Feeds a reader app can find from this page. */
  feeds?: { title: string; url: string }[];
}

/** Canonical link, Open Graph and JSON-LD. URLs are site paths; `originMarker` makes them absolute. */
export function headTags(meta: PageMeta): string {
  const abs = (path: string) => (/^https?:\/\//.test(path) ? path : `${originMarker}${path}`);
  const tags = [
    `<link rel="canonical" href="${escapeXml(abs(meta.url))}">`,
    `<meta property="og:type" content="${meta.article ? "article" : "website"}">`,
    `<meta property="og:title" content="${escapeXml(meta.title)}">`,
    `<meta property="og:site_name" content="${escapeXml(meta.siteTitle)}">`,
    `<meta property="og:url" content="${escapeXml(abs(meta.url))}">`,
  ];
  if (meta.description) {
    tags.push(`<meta name="description" content="${escapeXml(meta.description)}">`);
    tags.push(`<meta property="og:description" content="${escapeXml(meta.description)}">`);
  }
  if (meta.image) {
    tags.push(`<meta property="og:image" content="${escapeXml(abs(meta.image.url))}">`);
    if (meta.image.alt)
      tags.push(`<meta property="og:image:alt" content="${escapeXml(meta.image.alt)}">`);
    tags.push(`<meta name="twitter:card" content="summary_large_image">`);
  }
  const ld = (data: object) =>
    // `<` is escaped so text in the data can't close the script element.
    `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...data }).replaceAll("<", "\\u003c")}</script>`;
  if (meta.home)
    tags.push(
      ld({
        "@type": "WebSite",
        name: meta.siteTitle,
        url: abs("/"),
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${abs("/search")}?q={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      }),
    );
  if (meta.trail?.length)
    tags.push(
      ld({
        "@type": "BreadcrumbList",
        itemListElement: [...meta.trail, { title: meta.title, url: meta.url }].map((at, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: at.title,
          item: abs(at.url),
        })),
      }),
    );
  if (meta.article) {
    if (meta.article.publishedAt)
      tags.push(
        `<meta property="article:published_time" content="${escapeXml(meta.article.publishedAt)}">`,
      );
    tags.push(
      `<meta property="article:modified_time" content="${escapeXml(meta.article.updatedAt)}">`,
    );
    const data = {
      "@type": "BlogPosting",
      headline: meta.title,
      url: abs(meta.url),
      ...(meta.description ? { description: meta.description } : {}),
      ...(meta.image ? { image: abs(meta.image.url) } : {}),
      ...(meta.article.publishedAt ? { datePublished: meta.article.publishedAt } : {}),
      dateModified: meta.article.updatedAt,
      ...(meta.article.author ? { author: { "@type": "Person", name: meta.article.author } } : {}),
      publisher: { "@type": "Organization", name: meta.siteTitle },
    };
    tags.push(ld(data));
  }
  return tags.join("");
}

/** The parts of the head that hold whatever the theme writes: the owner's title, icon and privacy choice. */
export function ownerHead(html: string, meta: PageMeta): string {
  if (meta.ownTitle) {
    const title = `<title>${escapeXml(meta.ownTitle)}</title>`;
    html = html.replace(/<title\b[^>]*>[^<]*<\/title>/i, () => title);
  }
  let tags = "";
  for (const feed of /type=["']?application\/rss\+xml/i.test(html) ? [] : (meta.feeds ?? []))
    tags += `<link rel="alternate" type="application/rss+xml" title="${escapeXml(feed.title)}" href="${escapeXml(feed.url)}">`;
  // Read by every search engine, and it also works on a static copy, unlike a header.
  if (meta.hidden) tags += '<meta name="robots" content="noindex">';
  if (meta.icon && !/<link[^>]+rel=["']?(?:shortcut )?icon/i.test(html))
    tags += `<link rel="icon" href="${escapeXml(meta.icon)}">`;
  const at = html.search(/<\/head>/i);
  return !tags || at === -1 ? html : html.slice(0, at) + tags + html.slice(at);
}

/** Put tags into a page's head, unless the theme already set a canonical link itself. */
export function injectHead(html: string, tags: string): string {
  if (!tags || /<link[^>]+rel=["']?canonical/i.test(html)) return html;
  // A theme that writes its own description keeps it; two would confuse search engines.
  if (/<meta[^>]+name=["']?description["']?/i.test(html)) {
    tags = tags.replace(/<meta name="description" content="[^"]*">/, "");
  }
  const at = html.search(/<\/head>/i);
  return at === -1 ? html : html.slice(0, at) + tags + html.slice(at);
}

export interface FeedItem {
  title: string;
  url: string;
  description: string;
  publishedAt: string;
}

/** `at` is the page the feed belongs to: the site's home page, or a category's. */
export function rssFeed(
  site: { title: string; description: string },
  items: FeedItem[],
  at = "/",
): string {
  const o = originMarker;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${escapeXml(site.title)}</title><link>${o}${escapeXml(at)}</link><description>${escapeXml(site.description)}</description>
<atom:link href="${o}${escapeXml(feedUrl(at))}" rel="self" type="application/rss+xml"/>
${items
  .map(
    (i) =>
      `<item><title>${escapeXml(i.title)}</title><link>${o}${escapeXml(i.url)}</link><guid isPermaLink="true">${o}${escapeXml(i.url)}</guid><pubDate>${new Date(i.publishedAt).toUTCString()}</pubDate><description>${escapeXml(i.description)}</description></item>`,
  )
  .join("\n")}
</channel></rss>
`;
}

export const feedUrl = (at: string): string => `${at.replace(/\/$/, "")}/feed.xml`;

/** A short guide to the site for AI tools, in the form llmstxt.org describes. */
export function llmsTxt(
  site: { title: string; description: string },
  sections: { title: string; links: { title: string; url: string; about: string }[] }[],
): string {
  const line = (s: string) => s.replace(/\s+/g, " ").trim();
  const name = (s: string) => line(s).replace(/[[\]\\]/g, "\\$&");
  const address = (url: string) =>
    `${originMarker}${url}`.replaceAll("(", "%28").replaceAll(")", "%29");
  const parts = [`# ${line(site.title) || "Website"}`];
  if (line(site.description)) parts.push(`> ${line(site.description)}`);
  for (const { title, links } of sections)
    if (links.length)
      parts.push(
        `## ${title}`,
        links
          .map(
            (l) =>
              `- [${name(l.title)}](${address(l.url)})${line(l.about) ? `: ${line(l.about)}` : ""}`,
          )
          .join("\n"),
      );
  return `${parts.join("\n\n")}\n`;
}

export function sitemap(entries: { url: string; updatedAt: string }[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((e) => `<url><loc>${originMarker}${escapeXml(e.url)}</loc><lastmod>${e.updatedAt.slice(0, 10)}</lastmod></url>`).join("\n")}
</urlset>
`;
}
