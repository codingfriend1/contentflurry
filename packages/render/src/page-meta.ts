import { type Broker, type Doc, isPicture } from "@contentflurry/core";
import { feedUrl, type PageMeta, plainText } from "./seo.ts";
import type { SitePages } from "./site-pages.ts";
import { renderPrincipal } from "./viewers.ts";

/** What the head of a page says about it, for search engines and for sharing. */
export function pageMeta(
  { broker, pages }: { broker: Broker; pages: SitePages },
  doc: Doc | null,
  path: string,
  site: Doc | undefined,
  tags: Set<string>,
  listed = "",
): PageMeta {
  const s = site?.data ?? {};
  const siteTitle = String(s.title ?? "");
  const picture = (id: unknown): NonNullable<PageMeta["image"]> | null => {
    if (typeof id !== "string") return null;
    tags.add(`media:${id}`);
    const m = broker.images.get(renderPrincipal, id);
    if (!m || !isPicture(m)) return null;
    return { url: m.url, alt: m.alt, width: m.width, height: m.height };
  };
  const home = path === "/";
  const feed = { title: siteTitle, url: "/feed.xml" };
  const feeds = broker.types.posts ? [feed] : [];
  const homeTitle = home ? String(s.homeTitle ?? "") : "";
  const homeDescription = home ? String(s.homeDescription ?? "") : "";
  const icon = picture(s.icon)?.url ?? null;
  if (!doc) {
    return {
      title: listed || homeTitle || siteTitle,
      siteTitle,
      url: path,
      description: listed
        ? `${listed} on ${siteTitle}.`
        : homeDescription || String(s.tagline ?? ""),
      image: picture(s.shareImage),
      home,
      ownTitle: homeTitle,
      icon,
      feeds,
      hidden: s.hideFromSearch === true,
    };
  }
  const d = doc.data;
  const ownTitle = homeTitle || String(d.searchTitle ?? "");
  const title = ownTitle || String(d.title ?? d.name ?? siteTitle);
  const own = pages.postsBy(doc.type) ? pages.urlOf(doc) : null;
  // What the owner wrote for search engines stays whole. Anything else is cut where search
  // results cut it, at a word.
  const description =
    homeDescription ||
    (typeof d.searchDescription === "string" && d.searchDescription.trim()) ||
    plainText(d.excerpt || d.description || d.body || "", 155) ||
    (own ? `Everything about ${title} on ${siteTitle}.` : "");
  const image = picture(d.cover) ?? picture(s.shareImage);
  tags.add("names");
  // A role isn't a person's name, so search engines only hear a name someone chose.
  const author = () => {
    try {
      broker.get(renderPrincipal, doc.id);
      return broker.staff.publicName(doc.createdBy) || null;
    } catch {
      return null; // For members only, so search engines don't read it.
    }
  };
  const isArticle = "publishedAt" in (broker.types[doc.type]?.fields ?? {});
  return {
    title,
    siteTitle,
    url: home ? path : (pages.urlOf(doc) ?? path),
    description,
    image,
    ownTitle,
    icon,
    // Its own feed comes first, since some readers take only that one.
    feeds: own ? [{ title: `${title} · ${siteTitle}`, url: feedUrl(own) }, ...feeds] : feeds,
    hidden: s.hideFromSearch === true || d.hideFromSearch === true,
    home,
    trail: home ? [] : [{ title: siteTitle, url: "/" }, ...pages.filedUnder(doc, tags)],
    article: isArticle
      ? {
          publishedAt: (d.publishedAt as string | undefined) ?? null,
          updatedAt: doc.editedAt,
          author: author(),
        }
      : null,
  };
}
