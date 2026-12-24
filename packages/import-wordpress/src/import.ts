import {
  type Broker,
  ContentFlurryError,
  type Data,
  type Doc,
  existing,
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
import { type FieldDef, f, routeParams } from "@contentflurry/schema";
import { rawToHtml } from "./classic.ts";
import { type ExportFile, readExport } from "./export-file.ts";
import { createFetcher, type Fetcher } from "./fetch.ts";
import {
  convertField,
  everythingIn,
  type FieldChoice,
  type FieldContext,
  fieldsOf,
  isBlank,
  optionsOf,
} from "./fields.ts";
import { htmlToDoc, imageSources } from "./html.ts";
import { type MenuItem, parseMainMenu } from "./menu.ts";
import { readOnline } from "./online.ts";
import { plainText } from "./plain-text.ts";
import {
  hasPage,
  type KindChoice,
  type WordPressSite,
  type WpItem,
  type WpKind,
} from "./wordpress.ts";

export interface ImportOptions {
  /** Publish what is published on the old site. Without it everything arrives as drafts. */
  publish?: boolean;
  /** Bring the comments along: the name each person gave, what they wrote and when. Default true. */
  comments?: boolean;
  /** Keep the email address each commenter gave, so they can make their comments theirs. Default true. */
  addresses?: boolean;
  /** Copy the images, which the old site has to be online for. Default true. */
  images?: boolean;
  fetcher?: Fetcher;
  /** Where each of the old site's own content types goes, by its name there. The others stay behind. */
  types?: ReadonlyMap<string, KindChoice>;
  /** Where each old custom field goes, by its name there (see `fieldsOf`). The others stay behind. */
  fields?: ReadonlyMap<string, FieldChoice>;
  /** Who each old author is here: their number there (see `writersOf`) → an account. Anyone left out is `p`. */
  authors?: ReadonlyMap<number, string>;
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
  counts: Record<"posts" | "pages" | "categories" | "tags" | "images" | "comments", ImportCount>;
  /** The same for content types besides posts and pages, such as `book`. */
  others: Record<string, ImportCount>;
  published: number;
  redirects: number;
  /** Plain-language notes for the owner, most important first. */
  notes: string[];
  /** What's still to be done by hand, in plain words, and what it's about. */
  steps: { about: "timezone" | "comments" | "plugin"; says: string; plugin?: string }[];
}

/** An import fetches from the internet and changes the whole site, so it needs more than drafting. */
function mayImport(broker: Broker, p: Principal): void {
  if (!broker.may(p, "write", "settings"))
    throw new ContentFlurryError("CF-AUTH001", {
      principal: p.name,
      action: "import a site",
      permission: "manage settings",
    });
}

/** Read a site without storing anything, to ask about it before it's imported. */
export async function readWordPress(
  broker: Broker,
  p: Principal,
  from: string | readonly ExportFile[],
  fetcher: Fetcher = createFetcher(),
): Promise<WordPressSite> {
  mayImport(broker, p);
  return typeof from === "string" ? readOnline(from, fetcher) : readExport(from, fetcher);
}

/** Who wrote there, most first. `name` is empty when the site doesn't say, or shows an email address. */
export function writersOf(site: WordPressSite): { id: number; name: string; items: WpItem[] }[] {
  const names = new Map(site.users?.map((u) => [u.id, htmlToText(u.name ?? "")]));
  const by = new Map<number, WpItem[]>();
  for (const item of everythingIn(site))
    if (item.author) by.set(item.author, [...(by.get(item.author) ?? []), item]);
  return [...by]
    .map(([id, items]) => {
      const name = names.get(id) ?? "";
      return { id, name: /\S@\S/.test(name) ? "" : name, items };
    })
    .sort((a, b) => b.items.length - a.items.length);
}

/**
 * Copy a WordPress site in, from its address or from the files it exported: posts, pages,
 * categories, tags, comments, images and the site title. Only a file has what was never published,
 * and that arrives as drafts. Old addresses redirect to the new ones. Safe to run again, and either
 * way after the other: items imported before are skipped.
 */
export async function importWordPress(
  broker: Broker,
  p: Principal,
  from: string | readonly ExportFile[] | WordPressSite,
  options: ImportOptions = {},
): Promise<ImportReport> {
  mayImport(broker, p);
  const get = options.fetcher ?? createFetcher();
  const say = options.progress ?? (() => {});
  const read = typeof from === "object" && "root" in from;
  const step = (about: "timezone" | "comments", says: string) => report.steps.push({ about, says });
  if (!read) say(typeof from === "string" ? "Reading the site…" : "Reading the file…");
  const old = read ? from : await readWordPress(broker, p, from, get);
  const { root, categories, tags, pages, posts, users } = old;
  const baseUrl = new URL(root);
  const media = options.images === false ? [] : old.media;
  const home = old.complete ? await old.home() : null;
  // Asked before anything is copied: a post keeps the pictures it arrived with.
  if (old.complete && media.length && !home)
    throw new ContentFlurryError("CF-IMP005", { url: root });
  const source = sourceOf(broker, p, baseUrl);
  const notes = new Set<string>(old.notes);
  const count = (): ImportCount => ({ created: 0, alreadyImported: 0, failed: 0 });
  const report: ImportReport = {
    site: { title: old.title, tagline: old.tagline, url: root },
    counts: {
      posts: count(),
      pages: count(),
      categories: count(),
      tags: count(),
      images: count(),
      comments: count(),
    },
    others: {},
    published: 0,
    redirects: 0,
    notes: [],
    steps: [],
  };

  say(`Found ${posts.length} posts, ${pages.length} pages and ${media.length} images.`);

  // ---- Content types: where each of the old site's own goes.
  const kinds = old.kinds.flatMap((kind) => {
    const type = placeFor(kind);
    if (!type) return [];
    for (const note of kind.notes) notes.add(note);
    if (!isUsual(type)) report.others[type] = count();
    // Categories and tags come along, if it was sorted into some there.
    for (const [name, to] of [
      ["categories", "categories"],
      ["tags", "tags"],
    ] as const)
      if (
        kind.items.some((item) => item[name]?.length) &&
        !Object.hasOwn(broker.types[type]?.fields ?? {}, name) &&
        broker.fields.takes(type)
      )
        broker.fields.create(
          p,
          type,
          f.reference(to, { label: broker.kinds.called(to).many, many: true }),
          name,
        );
    // A type from a plugin may have no place for some of it.
    const added: string[] = [];
    for (const [name, field, has] of [
      ["body", f.richText({ label: "Text" }), (i) => i.content?.rendered],
      ["excerpt", f.text({ label: "Excerpt", multiline: true }), (i) => i.excerpt?.rendered],
      ["cover", f.media({ label: "Cover", accept: ["image/*"] }), (i) => i.featured_media && "1"],
    ] as [string, FieldDef & { label: string }, (item: WpItem) => string | 0 | undefined][]) {
      if (Object.hasOwn(broker.types[type]?.fields ?? {}, name)) continue;
      if (!kind.items.some((item) => String(has(item) || "").trim())) continue;
      if (!broker.fields.takes(type)) {
        notes.add(
          `${broker.kinds.called(type).many} have no place for the ${field.label.toLowerCase()} of “${kind.label}”, so it stayed behind.`,
        );
        continue;
      }
      broker.fields.create(p, type, field, name);
      added.push(`“${field.label}”`);
    }
    if (added.length)
      notes.add(
        `${broker.kinds.called(type).many} had no place for everything in “${kind.label}”, so they have ${added.length === 1 ? "a new field" : "new fields"}: ${added.join(", ")}. Your theme decides whether it shows.`,
      );
    return [{ ...kind, to: type }];
  });
  function placeFor({ type, label, items, wanted }: WpKind): string | null {
    const choice = options.types?.get(type);
    const n = items.length;
    if (!choice) {
      notes.add(
        options.types || !wanted
          ? `${n} of “${label}” stayed behind.`
          : `The old site also had ${n} of “${label}”, which stayed behind. To bring them, import it again in the admin, where you choose where they go.`,
      );
      return null;
    }
    if ("into" in choice && !canHold(broker, choice.into)) return null;
    return typeFor(choice, label);
  }
  function typeFor(choice: KindChoice, label: string): string | null {
    if ("into" in choice) return broker.types[choice.into]?.route ? choice.into : null;
    const same = Object.keys(broker.types).find(
      (t) =>
        canHold(broker, t) &&
        broker.kinds.called(t).one.toLowerCase() === choice.add.trim().toLowerCase(),
    );
    if (same) return same;
    try {
      return broker.kinds.create(p, choice.add);
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      notes.add(`“${label}” stayed behind. ${err.message}`);
      return null;
    }
  }
  // A file doesn't say where the pages of its categories and tags were.
  if (old.groups)
    for (const [group, items] of [
      ["categories", categories],
      ["post_tag", tags],
    ] as const) {
      if (!items.length) continue;
      const pages = await groupPages(group);
      for (const item of items) item.link = pages.get(item.slug) ?? item.link;
    }

  // ---- What was chosen in some custom fields becomes content of its own, which a field links to.
  const links = new Map<string, { to: string; items: WpItem[]; about?: string }>();
  const coming = [...posts, ...pages, ...kinds.flatMap((kind) => kind.items)];
  for (const found of fieldsOf(old, coming).fields) {
    const { key, field } = found;
    const choice = options.fields?.get(key);
    const into =
      choice && "into" in choice && old.groups?.[key]
        ? ["posts", "pages", ...kinds.map((kind) => kind.to)]
            .map((type) => broker.types[type]?.fields[choice.into])
            .find((def) => def?.kind === "reference")
        : undefined;
    const where =
      choice && "link" in choice
        ? choice.link
        : into?.kind === "reference" && typeof into.to === "string"
          ? { into: into.to }
          : undefined;
    const items = where && optionsOf(old, found);
    const to = items && typeFor(where, field.label);
    if (!to) continue;
    if (!isUsual(to)) report.others[to] ??= count();
    const pages = old.groups?.[key] ? await groupPages(key) : new Map<string, string>();
    if (old.groups?.[key] && !pages.size)
      notes.add(
        `The old site didn't say where the pages of “${field.label}” were, so their old addresses don't redirect.`,
      );
    links.set(key, {
      to,
      items: items.map((i) => ({ ...i, link: pages.get(i.slug) ?? "" })),
      ...(choice && "link" in choice && choice.about ? { about: choice.about } : {}),
    });
  }
  /** What an item chosen in a field is remembered as. Two fields can share a type, and then they share its items. */
  const linkKey = (to: string, item: WpItem) => `chosen:${to}:${item.id}`;
  /** The address of each page that lists what was sorted there, such as `/genre/crime/`. Only the old site knows. */
  async function groupPages(group: string): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const ask = async (path: string): Promise<unknown> => {
      const res = await get(`${root}/wp-json/wp/v2/${path}`, { maxBytes: 2 * 1024 * 1024 });
      return res.status === 200 ? JSON.parse(new TextDecoder().decode(res.bytes)) : null;
    };
    try {
      const about = (await ask(`taxonomies/${encodeURIComponent(group)}`)) as {
        rest_base?: unknown;
      } | null;
      const base = encodeURIComponent(String(about?.rest_base || group));
      for (let page = 1; page <= 20; page++) {
        const some = await ask(`${base}?per_page=100&page=${page}&_fields=slug,link`);
        if (!Array.isArray(some)) break;
        for (const one of some as WpItem[])
          if (typeof one?.link === "string" && hasPage(one)) found.set(String(one.slug), one.link);
        if (some.length < 100) break;
      }
    } catch {
      // It's offline, or keeps this to itself.
    }
    return found;
  }

  /** Where each old item goes, and what it's remembered as. */
  const places = new Map<WpItem, { type: string; key: string }>([
    ...posts.map((item) => [item, { type: "posts", key: `post:${item.id}` }] as const),
    ...pages.map((item) => [item, { type: "pages", key: `page:${item.id}` }] as const),
    ...kinds.flatMap(({ type, to, items }) =>
      items.map((item) => [item, { type: to, key: `${type}:${item.id}` }] as const),
    ),
  ]);
  // WordPress counts everything in one row, so a number is enough to find one.
  const placeOf = new Map([...places].map(([item, place]) => [String(item.id), place]));

  const done = broker.imports.find(p, source);
  // Saying when something was last changed is for who manages people, as saying who wrote it is.
  const mayDate = broker.may(p, "write", "people");
  const remember = (key: string, id: string) => {
    broker.imports.record(p, source, key, id);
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
      const doc = broker.find(p, type, { query: { slug }, drafts: true, limit: 1 })[0];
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
    const now = broker.addresses.find(p).find((a) => a.type === type);
    if (prefix === null || !now || now.chosen || now.prefix === prefix || prefixProblem(prefix))
      return;
    if (broker.find(p, type, { drafts: true, limit: 1 }).length) return;
    try {
      broker.addresses.update(p, { [type]: prefix });
      notes.add(
        `${name} keep their addresses from the old site, like /${prefix ? `${prefix}/` : ""}${slugOf(items[0] as WpItem)}.`,
      );
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      notes.add(`${name} have new addresses, and the old ones redirect: ${err.message}`);
    }
  };
  keep("posts", posts.filter(isPublic), "Posts");
  for (const { to, items } of kinds) keep(to, items.filter(isPublic), broker.kinds.called(to).many);
  for (const { to, items } of links.values())
    keep(
      to,
      items.filter((item) => item.link),
      broker.kinds.called(to).many,
    );
  // A category inside another one has its parent's name in its address too.
  keep(
    "categories",
    categories.filter((c) => !c.parent),
    "Categories",
  );
  keep("tags", tags, "Tags");

  // One that's here already under the same address is the same one, whoever made it.
  const sorts = [
    ...categories.map((item) => ({ type: "categories", item, key: `category:${item.id}` })),
    ...tags.map((item) => ({ type: "tags", item, key: `tag:${item.id}` })),
    ...new Map(
      [...links.values()].flatMap(({ to, items }) =>
        items.map(
          (item) => [linkKey(to, item), { type: to, item, key: linkKey(to, item) }] as const,
        ),
      ),
    ).values(),
  ];
  for (const { type, item, key } of sorts) {
    if (done.has(key)) continue;
    const same = broker.find(p, type, {
      query: { slug: slugOf(item) },
      drafts: true,
      limit: 1,
    })[0];
    if (same) remember(key, same.id);
  }

  const paths = new Map<string, string>();
  const keyOf = (path: string) => path.replace(/\/+$/, "") || "/";
  const plan: { type: string; item: WpItem; key: string; slug: string }[] = [
    ...sorts,
    // Parents first, so child pages can point at them.
    ...[...pages]
      .sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0))
      .map((item) => ({ type: "pages", item, key: `page:${item.id}` })),
    ...[...places].flatMap(([item, { type, key }]) =>
      type === "pages" && key.startsWith("page:") ? [] : [{ type, item, key }],
    ),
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
      return existing(broker.images.get(p, known), "image", known);
    }
    try {
      const res = await get(url, { maxBytes: maxMediaBytes });
      if (res.status !== 200) throw new Error(`status ${res.status}`);
      const m = broker.images.create(p, {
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
  for (const { item } of options.images === false ? [] : plan) {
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
      const left = URL.canParse(src, `${root}/`) ? new URL(src, `${root}/`) : null;
      // One that stays on the old site has to load on a page that's secure.
      if (left?.host === baseUrl.host && left.protocol === "http:") left.protocol = "https:";
      if (left?.protocol !== "https:") return null;
      // Images on the old site that couldn't be copied are already in the notes.
      if (left.host !== baseUrl.host) {
        notes.add(
          `“${title}” shows an image from another site (${left.host}). It still loads from there.`,
        );
      }
      return { src: left.href };
    },
    html: broker.may(p, "write", "html"),
    warn(message: string) {
      notes.add(`“${title}”: ${message}`);
    },
  });

  const site = broker.find(p, "branding", { drafts: true, limit: 1 })[0];
  const siteData: Data = {};
  // What the owner already chose here stays.
  const missing = (name: string) => !site?.data[name];
  if (missing("title")) siteData.title = old.title || "My site";
  if (missing("tagline")) siteData.tagline = old.tagline;
  const oldZone = zoneOf(old.timezone, old.hours ?? Number.NaN);
  if (missing("timezone") && oldZone) {
    siteData.timezone = oldZone;
    if (oldZone.startsWith("Etc/") || !old.timezone)
      step(
        "timezone",
        "The old site's clock was a fixed number of hours from UTC, so it's an hour out for part of the year in places with daylight saving. Choose your city under Settings → Site.",
      );
    else if (old.zoneGuessed)
      step(
        "timezone",
        `The file doesn't say which time zone the old site used. The times of its posts fit ${oldZone === "UTC" ? "UTC" : cityOf(oldZone)}, so it's that now, and each post shows the same day as before. Check it under Settings → Site.`,
      );
  }
  if (old.complete && missing("timezone") && !oldZone)
    step(
      "timezone",
      "The file doesn't say which time zone the old site used. Choose your city under Settings → Site, so each post shows the right day.",
    );
  const logo = mediaById.get(Number(old.logo));
  const tabIcon = mediaById.get(Number(old.icon));
  if (logo && missing("logo")) siteData.logo = logo;
  if (tabIcon && missing("icon")) siteData.icon = tabIcon;
  let siteDoc = site
    ? Object.keys(siteData).length
      ? broker.updateDraft(p, site.id, siteData, {
          baseVersionId: site.versionId,
          message: "Imported from WordPress",
        })
      : null
    : broker.createDraft(p, "branding", siteData, { message: "Imported from WordPress" });

  /** What was made now. `live` is what anyone could see on the old site. */
  const created: { id: string; type: string; key: string; live: boolean }[] = [];
  /** The field for what the old site said about each, for those that were a way of sorting there. */
  const aboutOf = new Map(
    [...links.values()].flatMap(({ to, items, about }) =>
      about ? items.map((item) => [linkKey(to, item), about] as const) : [],
    ),
  );
  const fieldContext = (title: string): FieldContext => ({
    zone: oldZone ?? String(site?.data.timezone ?? "UTC"),
    image: (of) => mediaById.get(Number(of)) ?? imageByUrl.get(urlKey(of))?.mediaId,
    item: () => undefined,
    link: convertContext(title).link,
    rich: (text) =>
      htmlToDoc(
        rawToHtml(text, {
          picture: () => undefined,
          attached: [],
          reusable: () => undefined,
          footnotes: [],
          warn: (message) => notes.add(`“${title}”: ${message}`),
        }),
        convertContext(title),
      ),
  });
  const idOf = (prefix: string, wpId: number | string | undefined) =>
    wpId ? done.get(`${prefix}:${wpId}`) : undefined;

  const writers = writersOf(old);
  if (!options.authors && writers.length > 1)
    notes.add(
      `The old site had ${writers.length} authors, and everything is yours now. To choose who each of them is, import from the admin instead.`,
    );
  say("Creating posts and pages…");
  for (const { type, item, key, slug } of plan) {
    const bucket = report.others[type] ?? report.counts[isUsual(type) ? type : "posts"];
    if (done.has(key)) {
      bucket.alreadyImported++;
      continue;
    }
    const title = htmlToText(item.title?.rendered ?? item.name ?? "") || slug;
    let data: Data;
    if (type === "categories" || type === "tags") {
      data = { name: htmlToText(item.name ?? "") || slug, slug };
      if (item.description) data.description = htmlToText(item.description);
    } else {
      const { fields = {} } = broker.types[type] ?? {};
      data = { title, slug };
      if (item.content) data.body = htmlToDoc(item.content.rendered, convertContext(title));
      const excerpt = htmlToText(item.excerpt?.rendered ?? "").replace(
        /\s*(\[(…|&hellip;|\.\.\.)\]|Continue reading.*)$/i,
        "",
      );
      if (excerpt) data.excerpt = excerpt;
      const about = aboutOf.get(key) ?? "";
      const aboutField = fields[about];
      if (excerpt && (aboutField?.kind === "text" || aboutField?.kind === "richText"))
        data[about] = convertField(aboutField, item.excerpt?.rendered ?? "", fieldContext(title));
      const cover = item.featured_media ? mediaById.get(item.featured_media) : undefined;
      if (cover) data.cover = cover;
      // One that was never out has no date yet. It gets one when it's published here.
      const dated = isPublic(item) || item.status === "private" || item.status === "password";
      if ("publishedAt" in fields) {
        // `date` is what the old site shows. Some sites have a wrong `date_gmt` from an earlier move.
        if (dated && item.date && oldZone)
          data.publishedAt = fromZoned(item.date, oldZone).toISOString();
        else if (dated && item.date_gmt) data.publishedAt = `${item.date_gmt}Z`;
        const cats = (item.categories ?? []).map((id) => idOf("category", id)).filter(Boolean);
        const tagIds = (item.tags ?? []).map((id) => idOf("tag", id)).filter(Boolean);
        if (cats.length) data.categories = cats;
        if (tagIds.length) data.tags = tagIds;
      }
      const parent = key.startsWith("page:") && idOf("page", item.parent);
      if (parent) data.parent = parent;
      const { titleField: titled = "title" } = broker.types[type] ?? {};
      if (titled !== "title") data[titled] = title;
      // A plugin's type may have no place for some of it.
      data = Object.fromEntries(Object.entries(data).filter(([name]) => name in fields));
    }
    try {
      const by = item.author ? options.authors?.get(item.author) : undefined;
      // When it was last changed there, so a theme's “Updated” date stays true.
      const editedAt = item.modified_gmt && mayDate ? `${item.modified_gmt}Z` : undefined;
      const doc = broker.createDraft(p, type, data, {
        message: `Imported from ${root}`,
        ...(by ? { by } : {}),
        ...(editedAt ? { editedAt } : {}),
      });
      remember(key, doc.id);
      if (item.status === "private") broker.setAudience(p, doc.id, "team");
      created.push({ id: doc.id, type, key, live: isPublic(item) || item.status === "private" });
      bucket.created++;
    } catch (err) {
      bucket.failed++;
      notes.add(
        `${label(type)} “${title}” couldn't be imported: ${isContentFlurryError(err) ? err.message : String(err)}`,
      );
    }
  }

  fillFields();
  arrangePosts();
  /** The order someone gave all posts there by hand, such as with a plugin, unless there's one here. */
  function arrangePosts() {
    if (!posts.some((item) => item.menu_order)) return;
    const now = broker.find(p, "branding", { drafts: true, limit: 1 })[0];
    const orders = now?.data.orders;
    const kept = orders && typeof orders === "object" && !Array.isArray(orders) ? orders : {};
    if (!now || (kept as Record<string, unknown>).posts) return;
    // As WordPress lists them: by that number, and the newest first where it's the same.
    const when = (item: WpItem) => item.date_gmt ?? item.date ?? "";
    const ids = [...posts]
      .sort((a, b) => (a.menu_order ?? 0) - (b.menu_order ?? 0) || when(b).localeCompare(when(a)))
      .flatMap((item) => done.get(`post:${item.id}`) ?? []);
    siteDoc = broker.updateDraft(
      p,
      now.id,
      { orders: { ...kept, posts: ids } },
      { baseVersionId: now.versionId, message: "Imported from WordPress" },
    );
  }
  /** What was in the old custom fields. On a second import it only fills what's empty. */
  function fillFields() {
    // Categories and tags can have fields of their own too.
    const filled = new Map([
      ...places,
      ...categories.map(
        (item) => [item, { type: "categories", key: `category:${item.id}` }] as const,
      ),
      ...tags.map((item) => [item, { type: "tags", key: `tag:${item.id}` }] as const),
    ]);
    const { fields: found, notes: left } = fieldsOf(old, [...filled.keys()]);
    for (const note of left) notes.add(note);
    const wanted = found.filter((field) => field.wanted);
    if (!options.fields && wanted.length)
      notes.add(
        `The old site had custom fields, and they stayed behind: ${wanted.map((field) => field.field.label).join(", ")}. To choose where each goes, import the file again in the admin.`,
      );
    const typeOf = (item: WpItem) => filled.get(item)?.type ?? "";
    const toHere = new Map(kinds.map(({ type, to }) => [type, to]));
    const filling = new Map<string, Data>();
    for (const { key, field, items } of found) {
      const choice = options.fields?.get(key);
      if (!choice) continue;
      if ("event" in choice) {
        let [brought, on] = [0, 0];
        for (const item of items) {
          const id = done.get(filled.get(item)?.key ?? "");
          const count = Number(item.fields?.[key]);
          if (!id || !Number.isInteger(count) || count < 1) continue;
          broker.insights.bring(p, choice.event, id, count);
          brought += count;
          on++;
        }
        notes.add(
          `“${field.label}” came over: ${brought.toLocaleString("en")} on ${on === 1 ? "one item" : `${on} items`}.`,
        );
        const { plugin } = choice.event;
        if (on && !report.steps.some((step) => step.plugin === plugin))
          report.steps.push({
            about: "plugin",
            plugin,
            says: `What visitors pressed on the old site is here, and shows once the ${plugin} plugin is on.`,
          });
        continue;
      }
      let unfit = 0;
      for (const type of new Set(items.map(typeOf))) {
        const link = links.get(key);
        let name = "into" in choice ? choice.into : "";
        if ("link" in choice) {
          if (!link) continue;
          // A second import finds the field the first one made.
          const there = Object.entries(broker.types[type]?.fields ?? {});
          name = there.find(([, f]) => f.kind === "reference" && f.to === link.to)?.[0] ?? "";
        }
        const add = "add" in choice ? here(choice.add) : link && !name && linkTo(link.to, field);
        if (add)
          try {
            name = broker.fields.create(p, type, add, key);
          } catch (err) {
            if (!isContentFlurryError(err)) throw err;
            notes.add(`The field “${field.label}” couldn't be added: ${err.message}`);
            continue;
          }
        const def = broker.types[type]?.fields[name];
        if (!def) continue;
        for (const item of items.filter((i) => typeOf(i) === type)) {
          const id = done.get(filled.get(item)?.key ?? "");
          if (!id) continue;
          const title = htmlToText(item.title?.rendered ?? "") || item.slug;
          const value = convertField(def, item.fields?.[key] ?? "", {
            ...fieldContext(title),
            item: (type, of) => {
              const chosen = link?.items.find((item) => item.name === of);
              if (chosen && link) return done.get(linkKey(link.to, chosen));
              const place = placeOf.get(of);
              return place?.type === type ? done.get(place.key) : undefined;
            },
          });
          if (value === undefined) unfit++;
          else {
            const data = filling.get(id) ?? {};
            if (isBlank(data, name)) filling.set(id, { ...data, [name]: value });
          }
        }
      }
      if (unfit)
        notes.add(
          `${unfit === 1 ? "One item had" : `${unfit} items had`} something in “${field.label}” that doesn't fit the field you chose, so it stayed behind.`,
        );
    }
    /** A field for what's of its own type now, such as “Genres”. */
    function linkTo(to: string, { kind, ...was }: FieldDef): FieldDef {
      const many = "many" in was && Boolean(was.many);
      return f.reference(to, {
        label: many ? broker.kinds.called(to).many : broker.kinds.called(to).one,
        ...(many ? { many: true } : {}),
      });
    }
    /** A field that linked to books there links to them here. */
    function here(def: FieldDef): FieldDef {
      return def.kind === "reference"
        ? { ...def, to: typeof def.to === "string" ? (toHere.get(def.to) ?? def.to) : def.to }
        : def;
    }
    const fresh = new Set(created.map((doc) => doc.id));
    for (const [id, all] of filling) {
      let doc: Doc;
      try {
        doc = broker.get(p, id, { drafts: true });
      } catch {
        // One that was imported before and is in the trash now.
        continue;
      }
      const data = Object.fromEntries(
        Object.entries(all).filter(([name]) => isBlank(doc.data, name)),
      );
      if (!Object.keys(data).length) continue;
      try {
        const saved = broker.updateDraft(p, id, data, {
          baseVersionId: doc.versionId,
          message: `Custom fields from ${root}`,
        });
        // One that was live stays live with it. One someone is still working on waits for them.
        if (options.publish && !fresh.has(id) && doc.status === "published" && saved.draftVersionId)
          broker.publish(p, id);
      } catch (err) {
        if (!isContentFlurryError(err)) throw err;
        notes.add(
          `“${String(doc.data.title)}”: its custom fields couldn't be added: ${err.message}`,
        );
      }
    }
  }

  // So lists and themes know of the old hearts at once.
  if ([...(options.fields?.values() ?? [])].some((choice) => "event" in choice))
    broker.insights.rank();

  // ---- Publish, then send old addresses to the new ones. Redirects to drafts start working once
  // they're published.
  if (options.publish) {
    say("Publishing…");
    const live = created.filter((doc) => doc.live);
    for (const doc of [...(siteDoc ? [{ id: siteDoc.id, type: "branding" }] : []), ...live]) {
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
  schedule();
  for (const { type, item, slug } of plan) {
    const from = oldPath(item.link);
    const to = newPath(type, { slug });
    if (from && to) redirect(from, to);
  }
  for (const item of images) {
    const id = mediaById.get(item.id);
    if (!id) continue;
    const to = existing(broker.images.get(p, id), "image", id).url;
    for (const u of [
      item.source_url,
      ...Object.values(item.media_details?.sizes ?? {}).map((s) => s.source_url),
    ]) {
      const from = oldPath(u);
      if (from) redirect(from, to);
    }
  }
  /** What was going to appear later there still does, if that's to come. */
  function schedule() {
    if (!options.publish) return;
    for (const { item, key } of plan) {
      const doc = created.find((d) => d.key === key);
      const at = item.status === "future" && item.date_gmt ? new Date(`${item.date_gmt}Z`) : null;
      if (!doc || !at || at.getTime() <= Date.now()) continue;
      const title = htmlToText(item.title?.rendered ?? "");
      try {
        broker.schedule.publishAt(p, doc.id, at);
        notes.add(`“${title}” is scheduled, as it was on the old site. Check its time.`);
      } catch (err) {
        notes.add(
          `“${title}” couldn't be scheduled: ${isContentFlurryError(err) ? err.message : String(err)}`,
        );
      }
    }
  }
  function redirect(from: string, to: string) {
    if (from === to || keyOf(from) === "/") return;
    try {
      broker.redirects.save(p, from, to);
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
    if (p.kind !== "user") {
      notes.add("Comments weren't copied. Only a person can bring them in.");
      return;
    }
    const found = await old.comments();
    if (!found) {
      notes.add("The old site doesn't share its comments, so they weren't copied.");
      return;
    }
    const names = new Set(users?.map((u) => u.id));
    const writerOf = new Map([...places.keys()].map((item) => [item.id, item.author]));
    const rows: ImportedComment[] = [];
    // Pingbacks and trackbacks are other sites announcing a link, not people talking.
    for (const c of found.filter((c) => (c.type ?? "comment") === "comment")) {
      const on = done.get(placeOf.get(String(c.post))?.key ?? "");
      if (!on) continue;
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
        ...(options.addresses === false ? {} : { email: c.author_email ?? "" }),
        text: commentText(c.content?.rendered ?? ""),
        at,
        waiting: c.status === "hold",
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
    const closed = [...places]
      .map(([item, { key }]) => ({ item, key }))
      .filter(({ item, key }) => item.comment_status === "closed" && fresh.has(key))
      .map(({ key }) => done.get(key) as string);
    report.counts.comments.created = broker.comments.bringIn(p, source, rows, closed);
    const waiting = rows.filter((row) => row.waiting && !done.has(row.key)).length;
    if (waiting)
      notes.add(
        `${waiting} comment${waiting === 1 ? " was" : "s were"} still waiting for approval there, and so here too. Once comments are on, approve them under Content → Comments.`,
      );
    if (report.counts.comments.created && !broker.comments.settings())
      step(
        "comments",
        "The comments are here but don't show yet. Turn comments on under Content → Comments.",
      );
  }

  // ---- The main menu, from the home page. Imported once; after that it's the owner's to edit.
  if (!done.has("menu:main")) {
    try {
      const res = home ?? (await old.home());
      const menu = res?.status === 200 ? parseMainMenu(new TextDecoder().decode(res.bytes)) : null;
      if (
        menu &&
        !broker.find(p, "menus", { query: { slug: "main" }, drafts: true, limit: 1 }).length
      ) {
        const local = (item: MenuItem): MenuItem => {
          const out: MenuItem = { label: item.label };
          if (item.url) out.url = menuTarget(item.url);
          if (item.children) out.children = item.children.map(local);
          return out;
        };
        const nav = broker.createDraft(p, "menus", {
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
  // Some are found while reading, such as how many comments there were.
  for (const note of old.notes) notes.add(note);
  // About the whole site first. One old post can have a dozen about its own text.
  const aboutOne = (note: string) => note.startsWith("“");
  const all = [...notes];
  report.notes = [...all.filter((n) => !aboutOne(n)), ...all.filter(aboutOne)].slice(0, 100);
  if (all.length > 100) report.notes.push(`And ${all.length - 100} more like these.`);
  options.log?.info("WordPress import finished", {
    source,
    published: report.published,
    redirects: report.redirects,
  });
  return report;
}

/** Whether old content can go in this type: it has pages, and isn't for sorting others. */
export const canHold = (broker: Broker, type: string): boolean =>
  Boolean(broker.types[type]?.route) &&
  type !== "categories" &&
  type !== "tags" &&
  !broker.isCollected(type);

/** The kinds every site has, which the report counts by name. */
const usual = ["posts", "pages", "categories", "tags"] as const;
const isUsual = (type: string): type is (typeof usual)[number] =>
  (usual as readonly string[]).includes(type);

/** Everything the public API gives is public. A file says what each one was. */
const isPublic = (item: WpItem) => !item.status || item.status === "publish";

/** Where things came from. The same site with or without www, so a file adds to what its address gave. */
function sourceOf(broker: Broker, p: Principal, url: URL): string {
  const at = (host: string) => `wordpress:${host}${url.pathname.replace(/\/+$/, "")}`;
  const other = url.host.startsWith("www.") ? url.host.slice(4) : `www.${url.host}`;
  const known = broker.imports.sources(p);
  return known.includes(at(other)) && !known.includes(at(url.host)) ? at(other) : at(url.host);
}

/** A comment's HTML as plain text, with its lines and paragraphs. Emoji come as pictures there. */
function commentText(source: string): string {
  return plainText(
    source.replace(/<img\b[^<>]*>/gi, (tag) =>
      /\bemoji\b/.test(tag) ? (/\balt="([^"]*)"/.exec(tag)?.[1] ?? "") : "",
    ),
  );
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

/** `America/New_York` is New York. */
const cityOf = (zone: string) => (zone.split("/").pop() ?? zone).replaceAll("_", " ");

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
