import type { Broker, Doc, Principal } from "@contentflurry/core";
import { routeParams } from "@contentflurry/schema";
import { type DrawnFor, renderPrincipal, viewerOf } from "./viewers.ts";

/** What's at each address of the site. */
export class SitePages {
  private readonly broker: Broker;

  constructor(broker: Broker) {
    this.broker = broker;
  }

  /** The item a visitor finds at an address, for a plugin's piece there. */
  at(path: string, member: DrawnFor = false): { id: string; type: string } | null {
    const viewer = viewerOf(member);
    const locale = this.broker.defaultLocale;
    const match = path === "/" ? null : this.broker.paths.resolve(viewer, path, locale);
    const doc =
      path === "/" ? this.home(viewer, locale) : match?.kind === "document" ? match.doc : null;
    return doc ? { id: doc.id, type: doc.type } : null;
  }

  /** Where an item is. Null when its type has no pages. */
  urlOf(doc: Doc): string | null {
    const pattern = this.broker.types[doc.type]?.route;
    if (!pattern) return null;
    let url = pattern;
    for (const param of routeParams(pattern)) {
      url = url.replace(`:${param}`, encodeURIComponent(String(doc.data[param] ?? "")));
    }
    return url;
  }

  /** The page the owner chose to show first, if this viewer can open it. */
  home(viewer: Principal, locale?: string): Doc | null {
    const site = this.broker.find(viewer, "branding", {
      limit: 1,
      ...(locale ? { locale } : {}),
    })[0];
    if (typeof site?.data.homePage !== "string") return null;
    try {
      const page = this.broker.get(viewer, site.data.homePage);
      return page.publishedVersionId ? page : null;
    } catch {
      return null;
    }
  }

  /** Where posts are listed when the home page is one of the owner's own pages, such as `/blog`. */
  postsPath(viewer: Principal, locale?: string): string | null {
    const under = this.broker.types.posts?.route?.replace(/\/:slug$/, "");
    return under && !under.includes(":") && this.home(viewer, locale) ? under : null;
  }

  /** Where everything of a kind is listed, such as `/books`. Posts have a place of their own. */
  listOf(type: string): string | null {
    const route = this.broker.types[type]?.route ?? "";
    // Categories and tags have no list of their own: each one's page is a list itself.
    const sorts = this.postsBy(type) && !this.broker.kinds.isMade(type);
    if (type === "posts" || sorts || !route.endsWith("/:slug")) return null;
    return route.slice(0, -"/:slug".length) || null;
  }

  /**
   * The list at this address, as a page. A theme without a `list` layout shows it like any page, so
   * its text has the links.
   */
  listAt(viewer: Principal, path: string, locale?: string) {
    const type = Object.keys(this.broker.types).find((t) => this.listOf(t) === path);
    if (!type) return null;
    const dated = "publishedAt" in (this.broker.types[type]?.fields ?? {});
    const items = this.broker.find(viewer, type, {
      limit: 500,
      ...(locale ? { locale } : {}),
      ...(dated ? { sort: { publishedAt: -1 } } : {}),
    });
    if (!items.length) return null;
    const title = this.broker.kinds.called(type).many;
    const line = (doc: Doc) => ({
      type: "listItem",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: String(doc.data.title ?? doc.data.name ?? "Untitled"),
              marks: [{ type: "link", attrs: { href: this.urlOf(doc) } }],
            },
          ],
        },
      ],
    });
    const body = { type: "doc", content: [{ type: "bulletList", content: items.map(line) }] };
    const data = { title, body, listOf: type };
    // It changes when one of them does.
    const editedAt =
      items
        .map((d) => d.editedAt)
        .sort()
        .at(-1) ?? "";
    const sort = dated ? { sort: { publishedAt: -1 } } : {};
    return {
      type,
      title,
      list: { type, ...sort },
      doc: { id: `list:${type}`, type: "pages", slug: null, url: path, editedAt, data },
    };
  }

  /** Which field of a post points to this type, such as `categories`. */
  postsBy(type: string): string | undefined {
    const fields = Object.entries(this.broker.types.posts?.fields ?? {});
    return fields.find(([, f]) => f.kind === "reference" && f.to === type)?.[0];
  }

  /** The first thing an item is filed under that has a page, such as its first category, for a trail. */
  filedUnder(doc: Doc, tags: Set<string>): { title: string; url: string }[] {
    for (const [name, field] of Object.entries(this.broker.types[doc.type]?.fields ?? {})) {
      if (field.kind !== "reference" || typeof field.to !== "string" || !this.postsBy(field.to))
        continue;
      const value = doc.data[name];
      const id = Array.isArray(value) ? value[0] : value;
      if (typeof id !== "string") continue;
      tags.add(`doc:${id}`);
      try {
        const up = this.broker.get(renderPrincipal, id);
        const url = this.urlOf(up);
        if (url) return [{ title: String(up.data.title ?? up.data.name ?? ""), url }];
      } catch {
        // Not published: no step for it.
      }
    }
    return [];
  }
}
