import {
  type Broker,
  ContentService,
  type Doc,
  InsightsService,
  type Principal,
} from "@contentflurry/core";
import { SandboxError } from "./sandbox.ts";
import type { SitePages } from "./site-pages.ts";
import { sized } from "./sized.ts";

/** An item as it's handed to a theme, before its fields are put on it. */
export interface PageItem {
  id: string;
  type: string;
  slug: string | null;
  url: string | null;
  editedAt: string;
  data: Doc["data"];
}

/** An item with its fields on it, beside what the site says about it. */
export const asItem = ({ data, ...own }: PageItem) => ({ ...data, ...own, status: "published" });

/** What one page reads while it's drawn. Each read adds a tag, so the page goes when that changes. */
export class PageReads {
  readonly tags: Set<string>;
  readonly viewer: Principal;
  private readonly broker: Broker;
  private readonly pages: SitePages;
  private readonly preview: Doc | undefined;
  private readonly staticSite: boolean;
  private readonly insights: InsightsService;
  private readonly content: ContentService;

  constructor(options: {
    broker: Broker;
    pages: SitePages;
    viewer: Principal;
    locale: string;
    /** A draft that stands in for its published version in every read. */
    preview: Doc | undefined;
    staticSite: boolean;
    tags: Set<string>;
  }) {
    const { broker, viewer, locale, preview, tags } = options;
    this.broker = broker;
    this.pages = options.pages;
    this.viewer = viewer;
    this.preview = preview;
    this.staticSite = options.staticSite;
    this.tags = tags;
    this.insights = new InsightsService(broker, viewer, {
      onRead: (tag) => tags.add(tag),
      page: true,
      all: true,
    });
    this.content = new ContentService(broker, viewer, {
      locale,
      insights: this.insights,
      onRead: (tag) => tags.add(tag),
      live: true,
      preview,
      fields: (doc, wanted) => {
        // A preview brings what's being written, which the broker hasn't looked at.
        const data = broker.withoutSensitive(doc.type, doc.data);
        return sized(
          broker,
          wanted
            ? Object.fromEntries(
                wanted.filter((f) => Object.hasOwn(data, f)).map((f) => [f, data[f]]),
              )
            : data,
          tags,
        ) as Doc["data"];
      },
    });
  }

  /** An item of the site, without what's sensitive. */
  item(doc: Doc): PageItem {
    this.tags.add(`doc:${doc.id}`);
    return {
      id: doc.id,
      type: doc.type,
      slug: doc.slug,
      url: this.pages.urlOf(doc),
      editedAt: doc.editedAt,
      data: sized(
        this.broker,
        this.broker.withoutSensitive(doc.type, doc.data),
        this.tags,
      ) as Doc["data"],
    };
  }

  /** All a theme can ask for. */
  answer(name: string, args: unknown): unknown {
    const a = (args ?? {}) as {
      type?: string;
      id?: string;
      name?: string;
    };
    switch (name) {
      case "content": {
        const { verb, ask } = args as { verb?: unknown; ask?: unknown };
        if (!["get", "find", "related", "count", "authors", "order"].includes(String(verb)))
          throw new SandboxError("error", "A theme can only read content.");
        return this.content.call(
          String(a.type),
          String(verb),
          (ask ?? {}) as Record<string, unknown>,
        );
      }
      case "media": {
        this.tags.add(`media:${a.id}`);
        const m = this.broker.images.get(this.viewer, String(a.id));
        if (!m) return null;
        const { id, url, alt, width, height, mime, srcset } = m;
        return { id, url, alt, width, height, mime, srcset };
      }
      case "comments": {
        const id = String(a.id);
        this.tags.add("comments");
        this.tags.add(`comments:${id}`);
        try {
          this.broker.get(this.viewer, id); // Only for a page this visitor can open.
        } catch {
          this.tags.add(`doc:${id}`);
          return null;
        }
        const comments = this.broker.comments.forPage(id);
        return (
          comments && { ...comments, open: comments.open && !this.staticSite && !this.preview }
        );
      }
      case "insights": {
        const id = String(a.id);
        try {
          this.broker.get(this.viewer, id); // Only for a page this visitor can open.
        } catch {
          this.tags.add(`doc:${id}`);
          return this.insights.nothing();
        }
        return this.insights.of([id]).get(id);
      }
      default:
        throw new SandboxError("error", `Unknown host function ${name}`);
    }
  }
}
