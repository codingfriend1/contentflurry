import type { Broker, Doc } from "@contentflurry/core";
import type { Drawing } from "./drawing.ts";
import { plainText } from "./seo.ts";
import type { SiteAbout } from "./site-about.ts";
import type { SitePages } from "./site-pages.ts";
import { renderPrincipal } from "./viewers.ts";

/** A new page, as an email about it says it. */
export interface NewsItem {
  id: string;
  title: string;
  url: string;
  description: string;
  image: { url: string; alt: string } | null;
}

/** Emails about new pages. */
export class Emails {
  private readonly broker: Broker;
  private readonly pages: SitePages;
  private readonly about: SiteAbout;
  private readonly drawing: Drawing;

  constructor(broker: Broker, pages: SitePages, about: SiteAbout, drawing: Drawing) {
    this.broker = broker;
    this.pages = pages;
    this.about = about;
    this.drawing = drawing;
  }

  /** What an email about a new page says. Null when it's not on the site. */
  get(id: string): NewsItem | null {
    let doc: Doc;
    try {
      doc = this.broker.get(renderPrincipal, id);
    } catch {
      return null;
    }
    const url = this.pages.urlOf(doc);
    const d = doc.data;
    return url
      ? {
          id,
          title: String(d.title ?? d.name ?? ""),
          url,
          description: plainText(d.excerpt || d.description || d.body || "", 300),
          image: this.about.picture(d.cover),
        }
      : null;
  }

  /** The newest pages of these types, by id. */
  newest(types: readonly string[], limit: number): string[] {
    return types
      .flatMap((type) =>
        this.broker.find(renderPrincipal, type, { sort: { publishedAt: -1 }, limit }),
      )
      .map((doc) => ({ id: doc.id, at: String(doc.data.publishedAt ?? doc.createdAt) }))
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, limit)
      .map((doc) => doc.id);
  }

  /**
   * An email about new pages, drawn by the theme's `email.tsx`. Null if it has none. It's the same for
   * everyone, like a page, so a theme never learns who is on the list.
   */
  async draw(
    ids: readonly string[],
    words: { opening: string; footer: string; stopUrl: string },
  ): Promise<string | null> {
    return this.drawing.email("theme:email.tsx", ids, words);
  }
}
