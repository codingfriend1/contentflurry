import { logoIcon } from "@contentflurry/core";
import { feedUrl, llmsTxt, rssFeed, sitemap } from "@contentflurry/render";
import { Hono } from "hono";
import type { Answering } from "../middleware/answers.ts";

/** What programs read: feeds, the sitemap, `robots.txt`, `llms.txt` and the site's icon. */
export function siteFeeds({ renderer, answers }: Answering): Hono {
  const app = new Hono();
  app.get("/robots.txt", (c) =>
    c.text(
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /_preview/\nDisallow: /_p/\nDisallow: /_hook/\nDisallow: /api/\n\nSitemap: ${answers.origin(c)}/sitemap.xml\n`,
    ),
  );
  // Browsers ask for this by themselves. A site without an icon of its own shows ContentFlurry's.
  app.get("/favicon.ico", (c) => {
    const icon = renderer.site.icon();
    c.header("Cache-Control", "public, max-age=3600");
    if (icon) return c.redirect(icon, 302);
    return c.body(logoIcon, 200, { "Content-Type": "image/svg+xml" });
  });
  app.get("/sitemap.xml", (c) =>
    c.body(answers.withOrigin(sitemap(renderer.feeds.sitemap()), c), 200, {
      "Content-Type": "application/xml; charset=utf-8",
    }),
  );
  app.get("/feed.xml", (c) =>
    c.body(answers.withOrigin(rssFeed(renderer.site.words(), renderer.feeds.latest()), c), 200, {
      "Content-Type": "application/rss+xml; charset=utf-8",
    }),
  );
  // WordPress's feed addresses, which feed readers already follow.
  // And their sitemaps'. A comments feed has no match, so it's the site's feed.
  for (const old of ["/wp-sitemap.xml", "/sitemap_index.xml"]) {
    app.get(old, (c) => c.redirect("/sitemap.xml", 301));
  }
  for (const old of ["/feed", "/feed/", "/rss", "/rss/", "/comments/feed", "/comments/feed/"]) {
    app.get(old, (c) => c.redirect("/feed.xml", 301));
  }
  // A feed for each category and tag, next to its page.
  app.get("/:page{.+}/feed.xml", (c, next) => {
    const page = new URL(c.req.url).pathname.slice(0, -"/feed.xml".length);
    const feed = renderer.feeds.at(page);
    if (!feed) return next();
    return c.body(answers.withOrigin(rssFeed(feed, feed.items, feed.url), c), 200, {
      "Content-Type": "application/rss+xml; charset=utf-8",
    });
  });
  for (const old of ["/:page{.+}/feed", "/:page{.+}/feed/"]) {
    app.get(old, (c, next) => {
      const feed = renderer.feeds.at(new URL(c.req.url).pathname.replace(/\/feed\/?$/, ""));
      return feed ? c.redirect(feedUrl(feed.url), 301) : next();
    });
  }
  app.get("/llms.txt", (c, next) => {
    const sections = renderer.feeds.guide();
    if (!sections) return next();
    return c.text(answers.withOrigin(llmsTxt(renderer.site.words(), sections), c));
  });
  return app;
}
