import {
  type Broker,
  ContentFlurryError,
  can,
  type Data,
  fromZoned,
  htmlToText,
  type ImportedComment,
  isContentFlurryError,
  isTimeZone,
  type Logger,
  maxMediaBytes,
  type Principal,
  prefixProblem,
} from "@contentflurry/core";
import { routeParams } from "@contentflurry/schema";
import { createFetcher, type Fetcher } from "./fetch.ts";
import { htmlToDoc, imageSources } from "./html.ts";
import { type MenuItem, parseMainMenu } from "./menu.ts";

export interface ImportOptions {
  /** Publish what is published on the old site. Without it everything arrives as drafts. */
  publish?: boolean;
  /** Bring the comments along: the name each person gave, what they wrote and when. Default true. */
  comments?: boolean;
  fetcher?: Fetcher;
  log?: Logger;
  /** Called with short progress messages, e.g. for a terminal. */
  progress?: (message: string) => void;
}

export interface ImportCount {
  created: number;
  alreadyImported: number;
  failed: number;
}

export interface ImportReport {
  site: { title: string; tagline: string; url: string };
  counts: Record<
    "posts" | "pages" | "categories" | "tags" | "authors" | "images" | "comments",
    ImportCount
  >;
  published: number;
  redirects: number;
  /** Plain-language notes for the owner, most important first. */
  notes: string[];
}

interface WpItem {
  id: number;
  link: string;
  slug: string;
  status?: string;
  title?: { rendered: string };
  name?: string;
  description?: string;
  content?: { rendered: string };
  excerpt?: { rendered: string };
  date?: string;
  date_gmt?: string;
  featured_media?: number;
  categories?: number[];
  tags?: number[];
  parent?: number;
  author?: number;
  comment_status?: string;
}

interface WpUser {
  id: number;
  name?: string;
  description?: string;
}

/** WordPress also gives away a website and profile pictures made from email addresses. Those stay there. */
interface WpComment {
  id: number;
  post: number;
  parent?: number;
  author?: number;
  author_name?: string;
  date?: string;
  date_gmt?: string;
  content?: { rendered: string };
  type?: string;
  status?: string;
}

interface WpMedia {
  id: number;
  source_url: string;
  mime_type: string;
  alt_text?: string;
  media_details?: {
    width?: number;
    height?: number;
    sizes?: Record<string, { source_url: string }>;
  };
}

const jsonMax = 50 * 1024 * 1024;
const maxPages = 100;

/**
 * Copy a WordPress site in through its public REST API: posts, pages, categories, tags, images and
 * the site title. Old addresses redirect to the new ones. Safe to run again: items imported before
 * are skipped.
 */
export async function importWordPress(
  broker: Broker,
  p: Principal,
  siteUrl: string,
  options: ImportOptions = {},
): Promise<ImportReport> {
  // An import fetches from the internet and changes the whole site, so it needs more than drafting.
  for (const permission of ["content:write:*", "media:write", "redirects:write"]) {
    if (!can(p, permission)) {
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "import a site",
        permission,
      });
    }
  }
  const get = options.fetcher ?? createFetcher();
  const say = options.progress ?? (() => {});
  const base = siteUrl.trim().replace(/\/+$/, "");
  const address = /^https?:\/\//i.test(base) ? base : `https://${base}`;
  if (!URL.canParse(address))
    throw new ContentFlurryError("CF-IMP001", {
      url: base || "An empty address",
      reason: "it isn't a web address",
    });
  const baseUrl = new URL(address);
  const root = baseUrl.toString().replace(/\/+$/, "");
  const source = `wordpress:${baseUrl.host}${baseUrl.pathname.replace(/\/+$/, "")}`;
  const notes = new Set<string>();
  const count = (): ImportCount => ({ created: 0, alreadyImported: 0, failed: 0 });
  const report: ImportReport = {
    site: { title: "", tagline: "", url: root },
    counts: {
      posts: count(),
      pages: count(),
      categories: count(),
      tags: count(),
      authors: count(),
      images: count(),
      comments: count(),
    },
    published: 0,
    redirects: 0,
    notes: [],
  };

  const json = async <T>(url: string): Promise<{ data: T; headers: Headers }> => {
    const res = await get(url, { maxBytes: jsonMax });
    if (res.status !== 200) {
      throw new ContentFlurryError("CF-IMP002", {
        url,
        reason: `it answered with status ${res.status}`,
      });
    }
    try {
      return { data: JSON.parse(new TextDecoder().decode(res.bytes)) as T, headers: res.headers };
    } catch {
      throw new ContentFlurryError("CF-IMP002", { url, reason: "the answer wasn't JSON" });
    }
  };
  const list = async <T>(endpoint: string): Promise<T[]> => {
    const all: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const { data, headers } = await json<T[]>(
        `${root}/wp-json/wp/v2/${endpoint}?per_page=100&page=${page}`,
      );
      all.push(...data);
      if (page >= Number(headers.get("x-wp-totalpages") ?? 1) || data.length === 0) break;
    }
    return all;
  };

  /** For what many sites keep to themselves: nothing instead of stopping the import. */
  const listIfOpen = async <T>(endpoint: string): Promise<T[] | null> => {
    try {
      return await list<T>(endpoint);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-IMP002") return null;
      throw err;
    }
  };

  say("Reading the site…");
  const info = (
    await json<{
      name?: string;
      description?: string;
      namespaces?: string[];
      timezone_string?: string;
      gmt_offset?: number | string;
      site_logo?: number;
      site_icon?: number;
    }>(`${root}/wp-json/`)
  ).data;
  if (!info.namespaces?.includes("wp/v2")) {
    throw new ContentFlurryError("CF-IMP002", {
      url: root,
      reason: "its REST API has no wp/v2 routes",
    });
  }
  report.site.title = htmlToText(info.name ?? "");
  report.site.tagline = htmlToText(info.description ?? "");
  const [categories, tags, pages, posts, media] = [
    await list<WpItem>("categories"),
    await list<WpItem>("tags"),
    await list<WpItem>("pages"),
    await list<WpItem>("posts"),
    await list<WpMedia>("media"),
  ];
  const users = await listIfOpen<WpUser>("users");
  say(`Found ${posts.length} posts, ${pages.length} pages and ${media.length} images.`);

  const done = broker.imported(p, source);
  const remember = (key: string, id: string) => {
    broker.recordImport(p, source, key, id);
    done.set(key, id);
  };

  // ---- Addresses: old path → new path, so links in content point at the new site.
  const oldPath = (link: string) => {
    try {
      const u = new URL(link);
      return u.host === baseUrl.host ? decodeURI(u.pathname) : null;
    } catch {
      return null;
    }
  };
  const newPath = (type: string, data: Data) => {
    const pattern = broker.types[type]?.route;
    if (!pattern) return null;
    return routeParams(pattern).reduce(
      (path, param) => path.replace(`:${param}`, encodeURIComponent(String(data[param] ?? ""))),
      pattern,
    );
  };
  // A slug already used by something that isn't this item (e.g. a page the owner made before
  // importing) gets a number, so the import never fails on it or overwrites the owner's page.
  const freeSlug = (type: string, key: string, wanted: string) => {
    const taken = (slug: string) => {
      const doc = broker.query(p, type, { where: { slug }, drafts: true, limit: 1 })[0];
      return doc !== undefined && doc.id !== done.get(key);
    };
    if (!taken(wanted)) return wanted;
    let n = 2;
    while (taken(`${wanted}-${n}`)) n++;
    notes.add(
      `“${wanted}” was already used on this site, so the imported ${type} is at “${wanted}-${n}”.`,
    );
    return `${wanted}-${n}`;
  };
  // A new site takes on the old one's addresses, so pages stay where people expect them. One that
  // already has posts (or categories, or tags) of its own keeps the addresses it has.
  const keep = (type: string, items: WpItem[], name: string) => {
    const prefix = sharedPrefix(items.map((item) => oldPath(item.link)));
    const now = broker.addresses(p).find((a) => a.type === type);
    if (prefix === null || !now || now.chosen || now.prefix === prefix || prefixProblem(prefix))
      return;
    if (broker.query(p, type, { drafts: true, limit: 1 }).length) return;
    try {
      broker.setAddresses(p, { [type]: prefix });
      notes.add(
        `${name} keep their addresses from the old site, like /${prefix ? `${prefix}/` : ""}${slugOf(items[0] as WpItem)}.`,
      );
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      notes.add(`${name} have new addresses, and the old ones redirect: ${err.message}`);
    }
  };
  keep("post", posts, "Posts");
  // A category inside another one has its parent's name in its address too.
  keep(
    "category",
    categories.filter((c) => !c.parent),
    "Categories",
  );
  keep("tag", tags, "Tags");

  const paths = new Map<string, string>();
  const keyOf = (path: string) => path.replace(/\/+$/, "") || "/";
  const plan: { type: string; item: WpItem; key: string; slug: string }[] = [
    ...categories.map((item) => ({ type: "category", item, key: `category:${item.id}` })),
    ...tags.map((item) => ({ type: "tag", item, key: `tag:${item.id}` })),
    // Parents first, so child pages can point at them.
    ...[...pages]
      .sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0))
      .map((item) => ({ type: "page", item, key: `page:${item.id}` })),
    ...posts.map((item) => ({ type: "post", item, key: `post:${item.id}` })),
  ].map((entry) => ({ ...entry, slug: freeSlug(entry.type, entry.key, slugOf(entry.item)) }));
  for (const { type, item, slug } of plan) {
    const from = oldPath(item.link);
    const to = newPath(type, { slug });
    // The old home page stays the home page.
    if (from && to && keyOf(from) !== "/") paths.set(keyOf(from), to);
  }

  // ---- Images: originals from the media library, plus any other image on the site used in content.
  const imageByUrl = new Map<string, { src: string; mediaId: string }>();
  const mediaById = new Map<number, string>();
  const urlKey = (u: string) => {
    try {
      const url = new URL(u, root);
      return url.host === baseUrl.host ? `${url.host}${decodeURI(url.pathname)}` : url.toString();
    } catch {
      return u;
    }
  };
  const addImage = async (
    url: string,
    input: { alt?: string; width?: number; height?: number },
    key?: string,
  ) => {
    const known = key ? done.get(key) : undefined;
    if (known) {
      report.counts.images.alreadyImported++;
      return broker.media(p, known);
    }
    try {
      const res = await get(url, { maxBytes: maxMediaBytes });
      if (res.status !== 200) throw new Error(`status ${res.status}`);
      const m = broker.addMedia(p, {
        bytes: res.bytes,
        filename: decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "image"),
        ...(input.alt ? { alt: input.alt } : {}),
        ...(input.width ? { width: input.width } : {}),
        ...(input.height ? { height: input.height } : {}),
      });
      if (key) remember(key, m.id);
      report.counts.images.created++;
      return m;
    } catch (err) {
      report.counts.images.failed++;
      notes.add(
        `An image couldn't be copied (${url}): ${isContentFlurryError(err) ? err.message : String((err as Error).message ?? err)}`,
      );
      return null;
    }
  };
  const images = media.filter((m) => m.mime_type?.startsWith("image/") && m.source_url);
  if (media.length > images.length) {
    notes.add(
      `${media.length - images.length} non-image files (like PDFs or audio) in the media library weren't copied. Links to them still point at the old site.`,
    );
  }
  say(`Copying ${images.length} images…`);
  await inBatches(images, 4, async (item) => {
    const d = item.media_details ?? {};
    const m = await addImage(
      item.source_url,
      {
        alt: item.alt_text ?? "",
        ...(d.width ? { width: d.width } : {}),
        ...(d.height ? { height: d.height } : {}),
      },
      `media:${item.id}`,
    );
    if (!m) return;
    mediaById.set(item.id, m.id);
    for (const u of [item.source_url, ...Object.values(d.sizes ?? {}).map((s) => s.source_url)]) {
      imageByUrl.set(urlKey(u), { src: m.url, mediaId: m.id });
    }
  });
  // Images used in content but missing from the library (e.g. uploaded by a plugin).
  const extra = new Set<string>();
  for (const { item } of plan) {
    for (const src of imageSources(item.content?.rendered ?? "")) {
      const key = urlKey(src);
      if (!imageByUrl.has(key) && key.startsWith(baseUrl.host))
        extra.add(new URL(src, root).toString());
    }
  }
  await inBatches([...extra], 4, async (url) => {
    const m = await addImage(url, {}, `url:${urlKey(url)}`);
    if (m) imageByUrl.set(urlKey(url), { src: m.url, mediaId: m.id });
  });

  // ---- Documents.
  const convertContext = (title: string) => ({
    link(href: string) {
      let url: URL;
      try {
        url = new URL(href, root);
      } catch {
        return href;
      }
      if (url.host !== baseUrl.host || href.startsWith("#")) return href;
      const image = imageByUrl.get(urlKey(href));
      if (image) return image.src;
      const path = paths.get(keyOf(decodeURI(url.pathname)));
      return (path ?? decodeURI(url.pathname)) + url.search + url.hash;
    },
    image(src: string) {
      const found = imageByUrl.get(urlKey(src));
      if (found) return found;
      if (!/^https:\/\//.test(src)) return null;
      // Images on the old site that couldn't be copied are already in the notes.
      if (new URL(src).host !== baseUrl.host) {
        notes.add(
          `“${title}” shows an image from another site (${new URL(src).host}). It still loads from there.`,
        );
      }
      return { src };
    },
    html: can(p, "content:rawHtml"),
    warn(message: string) {
      notes.add(`“${title}”: ${message}`);
    },
  });

  const site = broker.query(p, "site", { drafts: true, limit: 1 })[0];
  const siteData: Data = { title: report.site.title || "My site", tagline: report.site.tagline };
  // What the owner already chose here stays.
  const missing = (name: string) => !site?.data[name];
  const oldZone = zoneOf(info.timezone_string, Number(info.gmt_offset));
  if (missing("timezone") && oldZone) {
    siteData.timezone = oldZone;
    if (!info.timezone_string)
      notes.add(
        "The old site's clock is a fixed number of hours from UTC, so it's an hour out for part of the year in places with daylight saving. Choose your city under Settings → Site.",
      );
  }
  const logo = mediaById.get(Number(info.site_logo));
  const tabIcon = mediaById.get(Number(info.site_icon));
  if (logo && missing("logo")) siteData.logo = logo;
  if (tabIcon && missing("icon")) siteData.icon = tabIcon;
  const siteDoc = site
    ? broker.updateDraft(p, site.id, siteData, {
        baseVersionId: site.versionId,
        message: "Imported from WordPress",
      })
    : broker.createDraft(p, "site", siteData, { message: "Imported from WordPress" });

  const created: { id: string; type: string; key: string }[] = [];
  const idOf = (prefix: string, wpId: number | undefined) =>
    wpId ? done.get(`${prefix}:${wpId}`) : undefined;

  // ---- Authors: the names the old site shows. Their usernames and accounts stay there.
  const authorType = broker.types.post?.fields.author;
  const takesAuthors = authorType?.kind === "reference" && authorType.to === "person";
  const writers = new Set(posts.map((post) => post.author).filter(Boolean));
  if (takesAuthors) {
    const here = broker.query(p, "person", { drafts: true });
    for (const user of (users ?? []).filter((u) => writers.has(u.id))) {
      const key = `user:${user.id}`;
      const name = htmlToText(user.name ?? "");
      if (!name) continue;
      if (done.has(key)) {
        report.counts.authors.alreadyImported++;
        continue;
      }
      const same = here.find((person) => person.data.name === name);
      if (same) {
        remember(key, same.id);
        report.counts.authors.alreadyImported++;
        continue;
      }
      try {
        const bio = htmlToText(user.description ?? "");
        const person = broker.createDraft(
          p,
          "person",
          { name, ...(bio ? { bio } : {}) },
          { message: `Imported from ${root}` },
        );
        remember(key, person.id);
        created.push({ id: person.id, type: "person", key });
        report.counts.authors.created++;
      } catch (err) {
        report.counts.authors.failed++;
        notes.add(
          `The author “${name}” couldn't be imported: ${isContentFlurryError(err) ? err.message : String(err)}`,
        );
      }
    }
    if (writers.size && !users?.length)
      notes.add(
        "The old site doesn't say who wrote its posts, so they have no author. Add people under Content → Authors, then choose one on each post.",
      );
  }
  say("Creating posts and pages…");
  for (const { type, item, key, slug } of plan) {
    const bucket =
      report.counts[
        type === "category"
          ? "categories"
          : type === "tag"
            ? "tags"
            : (`${type}s` as "posts" | "pages")
      ];
    if (done.has(key)) {
      bucket.alreadyImported++;
      continue;
    }
    const title = htmlToText(item.title?.rendered ?? item.name ?? "") || slug;
    let data: Data;
    if (type === "category" || type === "tag") {
      data = { name: htmlToText(item.name ?? "") || slug, slug };
      if (type === "category" && item.description) data.description = htmlToText(item.description);
    } else {
      data = { title, slug, body: htmlToDoc(item.content?.rendered ?? "", convertContext(title)) };
      const excerpt = htmlToText(item.excerpt?.rendered ?? "").replace(
        /\s*(\[(…|&hellip;|\.\.\.)\]|Continue reading.*)$/i,
        "",
      );
      if (excerpt) data.excerpt = excerpt;
      const cover = item.featured_media ? mediaById.get(item.featured_media) : undefined;
      if (cover) data.cover = cover;
      if (type === "post") {
        // `date` is what the old site shows. Some sites have a wrong `date_gmt` from an earlier move.
        if (item.date && oldZone) data.publishedAt = fromZoned(item.date, oldZone).toISOString();
        else if (item.date_gmt) data.publishedAt = `${item.date_gmt}Z`;
        const by = takesAuthors ? idOf("user", item.author) : undefined;
        if (by) data.author = by;
        const cats = (item.categories ?? []).map((id) => idOf("category", id)).filter(Boolean);
        const tagIds = (item.tags ?? []).map((id) => idOf("tag", id)).filter(Boolean);
        if (cats.length) data.categories = cats;
        if (tagIds.length) data.tags = tagIds;
      } else {
        const parent = idOf("page", item.parent);
        if (parent) data.parent = parent;
      }
    }
    try {
      const doc = broker.createDraft(p, type, data, { message: `Imported from ${root}` });
      remember(key, doc.id);
      created.push({ id: doc.id, type, key });
      bucket.created++;
    } catch (err) {
      bucket.failed++;
      notes.add(
        `${label(type)} “${title}” couldn't be imported: ${isContentFlurryError(err) ? err.message : String(err)}`,
      );
    }
  }

  // ---- Publish, then send old addresses to the new ones. Redirects to drafts start working once
  // they're published.
  if (options.publish) {
    say("Publishing…");
    for (const doc of [{ id: siteDoc.id, type: "site", key: "" }, ...created]) {
      try {
        broker.publish(p, doc.id);
        report.published++;
      } catch (err) {
        notes.add(
          `Couldn't publish a ${doc.type}: ${isContentFlurryError(err) ? err.message : String(err)}`,
        );
      }
    }
  }
  for (const { type, item, slug } of plan) {
    const from = oldPath(item.link);
    const to = newPath(type, { slug });
    if (from && to) redirect(from, to);
  }
  for (const item of images) {
    const id = mediaById.get(item.id);
    if (!id) continue;
    const to = broker.media(p, id).url;
    for (const u of [
      item.source_url,
      ...Object.values(item.media_details?.sizes ?? {}).map((s) => s.source_url),
    ]) {
      const from = oldPath(u);
      if (from) redirect(from, to);
    }
  }
  function redirect(from: string, to: string) {
    if (from === to || keyOf(from) === "/") return;
    try {
      broker.setRedirect(p, from, to);
      report.redirects++;
    } catch (err) {
      notes.add(
        `The old address ${from} couldn't be redirected: ${isContentFlurryError(err) ? err.message : String(err)}`,
      );
    }
  }

  if (options.comments !== false) {
    say("Copying comments…");
    await importComments();
  }
  async function importComments() {
    if (p.kind !== "user" || !can(p, "content:publish:*")) {
      notes.add(
        "Comments weren't copied. Someone who can publish everything on this site can run the import again to add them.",
      );
      return;
    }
    const found = await listIfOpen<WpComment>("comments");
    if (!found) {
      notes.add("The old site doesn't share its comments, so they weren't copied.");
      return;
    }
    const names = new Set(users?.map((u) => u.id));
    const writerOf = new Map([...posts, ...pages].map((item) => [item.id, item.author]));
    const rows: ImportedComment[] = [];
    // Pingbacks and trackbacks are other sites announcing a link, not people talking.
    for (const c of found.filter((c) => (c.type ?? "comment") === "comment")) {
      const on = idOf("post", c.post) ?? idOf("page", c.post);
      if (!on || (c.status && c.status !== "approved")) continue;
      const key = `comment:${c.id}`;
      // Those already here go along too, so a new answer finds the comment it belongs to.
      if (done.has(key)) report.counts.comments.alreadyImported++;
      const at =
        c.date && oldZone
          ? fromZoned(c.date, oldZone).toISOString()
          : c.date_gmt
            ? new Date(`${c.date_gmt}Z`).toISOString()
            : new Date().toISOString();
      rows.push({
        key,
        on,
        to: c.parent ? `comment:${c.parent}` : null,
        name: htmlToText(c.author_name ?? ""),
        text: commentText(c.content?.rendered ?? ""),
        at,
        // Readers can have an account there too, so only people who have written for the site count.
        role: !c.author
          ? null
          : c.author === writerOf.get(c.post)
            ? "author"
            : names.has(c.author)
              ? "team"
              : null,
      });
    }
    const fresh = new Set(created.map((d) => d.key));
    const closed = [
      ...posts.map((item) => ({ item, key: `post:${item.id}` })),
      ...pages.map((item) => ({ item, key: `page:${item.id}` })),
    ]
      .filter(({ item, key }) => item.comment_status === "closed" && fresh.has(key))
      .map(({ key }) => done.get(key) as string);
    report.counts.comments.created = broker.comments.bringIn(p, source, rows, closed);
    if (found.length >= maxPages * 100)
      notes.add(
        `The old site has a great many comments. The newest ${(maxPages * 100).toLocaleString("en")} were copied.`,
      );
    if (report.counts.comments.created && !broker.comments.settings())
      notes.add(
        "The comments are here but don't show yet. Turn comments on under Content → Comments.",
      );
  }

  // ---- The main menu, from the home page. Imported once; after that it's the owner's to edit.
  if (!done.has("menu:main")) {
    try {
      const res = await get(`${root}/`, { maxBytes: 2 * 1024 * 1024 });
      const menu = res.status === 200 ? parseMainMenu(new TextDecoder().decode(res.bytes)) : null;
      if (
        menu &&
        !broker.query(p, "navigation", { where: { slug: "main" }, drafts: true, limit: 1 }).length
      ) {
        const local = (item: MenuItem): MenuItem => {
          const out: MenuItem = { label: item.label };
          if (item.url) out.url = menuTarget(item.url);
          if (item.children) out.children = item.children.map(local);
          return out;
        };
        const nav = broker.createDraft(p, "navigation", {
          name: "Main menu",
          slug: "main",
          items: menu.map(local),
        });
        remember("menu:main", nav.id);
        if (options.publish) broker.publish(p, nav.id);
        say("Imported the main menu.");
      }
    } catch (err) {
      notes.add(
        `The main menu couldn't be imported: ${isContentFlurryError(err) ? err.message : String(err)}`,
      );
    }
  }
  /** A menu link on the old site, as an address on this one. */
  function menuTarget(href: string): string {
    let path: string | null;
    try {
      path = oldPath(new URL(href, `${root}/`).toString());
    } catch {
      return href;
    }
    if (path === null) return href;
    for (const candidate of [path, path.replace(/\/+$/, "") || "/"]) {
      const match = broker.resolvePath(p, candidate);
      if (match.kind === "redirect") return match.to;
      if (match.kind === "document") return candidate;
    }
    if (path !== "/") notes.add(`The menu links to ${path}, which isn't on this site yet.`);
    return path;
  }

  if (!options.publish && created.length) {
    notes.add(
      "Everything arrived as drafts. Publish them from the admin when you're happy with them.",
    );
  }
  notes.add("Widgets, plugins and user accounts aren't imported.");
  report.notes = [...notes].slice(0, 100);
  options.log?.info("WordPress import finished", {
    source,
    published: report.published,
    redirects: report.redirects,
  });
  return report;
}

/** A comment's HTML as plain text, with its lines and paragraphs. Emoji come as pictures there. */
export function commentText(source: string): string {
  return htmlToText(
    source
      .replace(/<img\b[^<>]*>/gi, (tag) =>
        /\bemoji\b/.test(tag) ? (/\balt="([^"]*)"/.exec(tag)?.[1] ?? "") : "",
      )
      .replace(/<br\b[^<>]*>/gi, "\uE000")
      .replace(/<\/(?:p|div|li|blockquote|pre|h[1-6])>/gi, "\uE001"),
  )
    .replace(/ ?\uE000 ?/g, "\n")
    .replace(/ ?\uE001 ?/g, "\n\n")
    .trim();
}

/** What comes before the last part in every one of these addresses, or null when they differ. */
function sharedPrefix(paths: (string | null)[]): string | null {
  const found = new Set(
    paths.map((path) => {
      const parts = path?.split("/").filter(Boolean) ?? [];
      return parts.length ? parts.slice(0, -1).join("/") : null;
    }),
  );
  const [prefix] = found;
  // A site with one post, or a day's worth, can look as if its date were a prefix.
  return found.size === 1 && prefix != null && !/^\d{4}(\/|$)/.test(prefix) ? prefix : null;
}

/** The old site's time zone: a named one, or a whole number of hours from UTC. */
function zoneOf(name: string | undefined, hours: number): string | null {
  if (isTimeZone(name)) return name;
  if (!Number.isInteger(hours) || Math.abs(hours) > 12) return null;
  // These names count the other way round: Etc/GMT+5 is five hours behind UTC.
  return hours ? `Etc/GMT${hours < 0 ? "+" : "-"}${Math.abs(hours)}` : "UTC";
}

function slugOf(item: WpItem): string {
  let slug = item.slug ?? "";
  try {
    slug = decodeURIComponent(slug);
  } catch {}
  slug = slug
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || `item-${item.id}`;
}

function label(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

async function inBatches<T>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}
