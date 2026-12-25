import type { Broker } from "@contentflurry/core";
import { type FeedItem, plainText } from "./seo.ts";
import type { SiteAbout } from "./site-about.ts";
import type { SitePages } from "./site-pages.ts";
import { renderPrincipal } from "./viewers.ts";

/** What the site has, for programs that read it: search engines, feed readers and AI tools. */
export class Feeds {
  private readonly broker: Broker;
  private readonly pages: SitePages;
  private readonly about: SiteAbout;

  constructor(broker: Broker, pages: SitePages, about: SiteAbout) {
    this.broker = broker;
    this.pages = pages;
    this.about = about;
  }

  /** Every published page with an address, for the sitemap. */
  sitemap(): { url: string; updatedAt: string }[] {
    if (this.about.isHidden()) return [];
    const entries = [{ url: "/", updatedAt: new Date().toISOString() }];
    const front = this.pages.home(renderPrincipal);
    const posts = this.pages.postsPath(renderPrincipal);
    if (posts && this.broker.paths.resolve(renderPrincipal, posts).kind === "none")
      entries.push({ url: posts, updatedAt: new Date().toISOString() });
    for (const [type, def] of Object.entries(this.broker.types)) {
      if (!def.route) continue;
      const list = this.pages.listOf(type);
      if (
        list &&
        this.broker.paths.resolve(renderPrincipal, list).kind === "none" &&
        this.pages.listAt(renderPrincipal, list)
      )
        entries.push({ url: list, updatedAt: new Date().toISOString() });
      // shortcut: 500 per type is plenty for most sites. One with more needs a sitemap index.
      for (const doc of this.broker.find(renderPrincipal, type, { limit: 500 })) {
        const url = this.pages.urlOf(doc);
        if (doc.id === front?.id || doc.data.hideFromSearch === true) continue;
        if (url) entries.push({ url, updatedAt: doc.updatedAt });
      }
    }
    return entries;
  }

  /** What the site has, for AI tools, or null when the owner doesn't want it found by searching. */
  guide(): { title: string; links: { title: string; url: string; about: string }[] }[] | null {
    if (this.about.isHidden()) return null;
    const front = this.pages.home(renderPrincipal);
    // Pages say what the site is about, so they come first.
    const types = Object.entries(this.broker.types).sort(
      ([a], [b]) => Number(b === "pages") - Number(a === "pages"),
    );
    return types.flatMap(([type, def]) => {
      if (!def.route) return [];
      const newest = "publishedAt" in def.fields;
      const docs = this.broker.find(renderPrincipal, type, {
        limit: 100,
        ...(newest ? { sort: { publishedAt: -1 } } : {}),
      });
      const links = docs.flatMap((doc) => {
        const url = doc.id === front?.id ? "/" : this.pages.urlOf(doc);
        const d = doc.data;
        if (!url || d.hideFromSearch === true) return [];
        const about = plainText(d.searchDescription || d.excerpt || d.description || d.body, 160);
        return [{ title: String(d.title ?? d.name ?? url), url, about }];
      });
      return [{ title: this.broker.kinds.called(type).many, links }];
    });
  }

  /** The feed of a page that lists posts, such as a category's. Also at an address it had before. */
  at(path: string): { title: string; description: string; url: string; items: FeedItem[] } | null {
    let at: string;
    try {
      at = decodeURI(path);
    } catch {
      return null;
    }
    let match = this.broker.paths.resolve(renderPrincipal, at);
    if (match.kind === "none") match = this.broker.paths.resolve(renderPrincipal, `${at}/`);
    if (match.kind === "redirect") match = this.broker.paths.resolve(renderPrincipal, match.to);
    if (match.kind !== "document") return null;
    const { doc } = match;
    const field = this.pages.postsBy(doc.type);
    const url = this.pages.urlOf(doc);
    if (!field || !url) return null;
    return {
      title: `${String(doc.data.name ?? doc.data.title ?? "")} · ${this.about.words().title}`,
      description: plainText(doc.data.description ?? "", 300),
      url,
      items: this.latest(20, { [field]: doc.id }),
    };
  }

  /** The newest posts, for the RSS feed. */
  latest(limit = 20, query?: Record<string, string>): FeedItem[] {
    if (!this.broker.types.posts) return [];
    return this.broker
      .find(renderPrincipal, "posts", {
        sort: { publishedAt: -1 },
        limit,
        ...(query ? { query } : {}),
      })
      .flatMap((doc) => {
        const url = this.pages.urlOf(doc);
        return url
          ? [
              {
                title: String(doc.data.title ?? ""),
                url,
                description: plainText(doc.data.excerpt || doc.data.body || "", 300),
                publishedAt: String(doc.data.publishedAt ?? doc.createdAt),
              },
            ]
          : [];
      });
  }
}
