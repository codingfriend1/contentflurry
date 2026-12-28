import { type Broker, ContentFlurryError, type Doc, type Principal } from "@contentflurry/core";
import type { ContentType, FieldDef } from "@contentflurry/schema";
import type { PMNode } from "@contentflurry/text";
import { zoneOffset } from "@contentflurry/time-zones";
import { docToBlocks, escapeHtml } from "./blocks.ts";
import { writePhpList } from "./php.ts";

// The way back: a site as the file that WordPress's own importer reads, which is also what its
// Tools → Export makes and what this package imports.

/** A setting to type in WordPress, since the file can't carry it. */
export interface WordPressStep {
  where: string;
  what: string;
  value: string;
}

export interface WordPressExport {
  /** For WordPress's Tools → Import. */
  xml: string;
  /** A small plugin that tells WordPress about the site's own content types, when it has any. */
  plugin: string | null;
  counts: Record<
    "posts" | "pages" | "others" | "categories" | "tags" | "images" | "comments",
    number
  >;
  /** What to set there, so pages keep their addresses. */
  steps: WordPressStep[];
  /** What stays behind, in plain words. */
  notes: string[];
}

/** Fields that WordPress has a place of its own for. */
const placed = new Set([
  "title",
  "name",
  "slug",
  "body",
  "excerpt",
  "cover",
  "publishedAt",
  "categories",
  "tags",
  "parent",
]);
/** Where the most used search plugin for WordPress keeps the same things. */
const searchFields: Record<string, string> = {
  searchTitle: "_yoast_wpseo_title",
  searchDescription: "_yoast_wpseo_metadesc",
  hideFromSearch: "_yoast_wpseo_meta-robots-noindex",
};

// XML can't hold these at all, not even escaped.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they're what is taken out
const unwritable = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
const xmlText = (value: unknown): string => escapeHtml(String(value ?? "").replace(unwritable, ""));
const cdata = (value: unknown): string =>
  `<![CDATA[${String(value ?? "")
    .replace(unwritable, "")
    .replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
const tag = (name: string, value: unknown): string => `<${name}>${cdata(value)}</${name}>`;
const meta = (key: string, value: unknown): string =>
  `<wp:postmeta>${tag("wp:meta_key", key)}${tag("wp:meta_value", value)}</wp:postmeta>`;

/** Plain words where WordPress takes HTML, so `<b>` in a title stays those three signs. */
const plain = (value: unknown): string =>
  text(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const words = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const ids = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");

/**
 * Everything `me` can see, for WordPress. `address` is where this site is online: WordPress fetches the
 * images from there. The names in it are the ones shown on the site. Email addresses of
 * people who commented come along too.
 */
export function toWordPress(broker: Broker, me: Principal, address: string): WordPressExport {
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address))
    throw new ContentFlurryError("CF-IMP007", { address });
  const root = new URL(address).origin;
  const all = (type: string): Doc[] => {
    const found: Doc[] = [];
    for (let after = ""; ; ) {
      const step = broker.find(me, type, { drafts: true, after, limit: 500 });
      found.push(...step);
      after = step.at(-1)?.id ?? "";
      if (step.length < 500) return found.reverse();
    }
  };
  const notes: string[] = [];
  const site = broker.find(me, "branding", { limit: 1 })[0]?.data ?? {};
  const zone = text(site.timezone) || "UTC";
  const clock = (at: number) => new Date(at).toISOString().slice(0, 19).replace("T", " ");
  const dates = (iso: string) => {
    const at = Date.parse(iso);
    return { utc: clock(at), here: clock(at + zoneOffset(zone, at) * 60_000), at };
  };

  // ---- Numbers. WordPress keeps the ones here when it has nothing under them yet.
  let last = 0;
  const numbers = new Map<string, number>();
  const numberOf = (id: string): number => {
    const known = numbers.get(id);
    if (known) return known;
    numbers.set(id, ++last);
    return last;
  };

  // ---- Images that WordPress can fetch.
  const images = new Map<string, { number: number; url: string }>();
  const imageItems: string[] = [];
  let hidden = 0;
  for (let after = ""; ; ) {
    const step = broker.images.find(me, { limit: 100, ...(after ? { after } : {}) });
    for (const image of step) {
      if (!broker.images.isPublic(image.id)) {
        hidden++;
        continue;
      }
      const url = new URL(image.url, `${root}/`).href;
      const number = numberOf(image.id);
      images.set(image.id, { number, url });
      const { utc, here } = dates(image.createdAt);
      imageItems.push(
        `<item><title>${cdata(image.filename.replace(/\.\w+$/, ""))}</title><link>${xmlText(url)}</link><guid isPermaLink="false">${xmlText(url)}</guid><description></description>${tag("content:encoded", "")}${tag("excerpt:encoded", plain(image.caption))}<wp:post_id>${number}</wp:post_id>${tag("wp:post_date", here)}${tag("wp:post_date_gmt", utc)}${tag("wp:comment_status", "closed")}${tag("wp:ping_status", "closed")}${tag("wp:post_name", image.filename.replace(/\.\w+$/, ""))}${tag("wp:status", "inherit")}<wp:post_parent>0</wp:post_parent><wp:menu_order>0</wp:menu_order>${tag("wp:post_type", "attachment")}${tag("wp:post_password", "")}<wp:is_sticky>0</wp:is_sticky>${tag("wp:attachment_url", url)}${image.alt ? meta("_wp_attachment_image_alt", image.alt) : ""}</item>`,
      );
    }
    after = step.at(-1)?.id ?? "";
    if (step.length < 100) break;
  }
  if (hidden)
    notes.push(
      `${words(hidden, "image isn't", "images aren't")} on a live page, so WordPress can't fetch ${hidden === 1 ? "it" : "them"}. You find ${hidden === 1 ? "it" : "them"} in your site's data folder, in \`media\`.`,
    );
  const absolute = (src: string) => (src.startsWith("/media/") ? root + src : src);

  // ---- People, by the name they show. What their account is called was never public.
  const addresses = broker.imports.addresses(me);
  const people = new Map<string, { login: string; name: string; email: string; number: number }>();
  const writer = (id: string) => {
    const known = people.get(id);
    if (known) return known;
    const name = broker.staff.byline(id) || "Author";
    const base =
      name
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "") || "author";
    const taken = new Set([...people.values()].map((one) => one.login));
    let login = base;
    for (let i = 2; taken.has(login); i++) login = `${base}${i}`;
    const email = addresses.people.get(id) ?? "";
    const made = { login, name, email, number: people.size + 1 };
    people.set(id, made);
    return made;
  };

  // ---- Which kinds come along, and what WordPress will call each. It allows 20 letters.
  const kinds = new Map<string, { key: string; def: ContentType }>([
    ["posts", { key: "post", def: broker.types.posts as ContentType }],
    ["pages", { key: "page", def: broker.types.pages as ContentType }],
  ]);
  const left: string[] = [];
  for (const [type, def] of Object.entries(broker.types)) {
    if (kinds.has(type) || def.single === true) continue;
    if (["categories", "tags", "menus"].includes(type)) continue;
    // Such as messages from a form or orders. WordPress would treat them as pages.
    if (broker.isPrivateType(type)) {
      if (broker.count(me, type, { drafts: true })) left.push(broker.kinds.called(type).many);
      continue;
    }
    const base =
      type
        .replace(/^plugins\./, "")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "_")
        .slice(0, 18) || "type";
    // Words WordPress uses for its own.
    const taken = new Set(["type", "action", "author", "order", "theme", "post", "page"]);
    for (const { key } of kinds.values()) taken.add(key);
    let key = base;
    for (let i = 2; taken.has(key); i++) key = `${base}${i}`;
    kinds.set(type, { key, def });
  }
  if (left.length)
    notes.push(
      `${left.join(", ")}: only people who work here can read these, so they aren't in the file. Download them from their own pages.`,
    );

  // ---- Categories and tags.
  const terms: string[] = [];
  const termsOf = (type: "categories" | "tags") => {
    const found = new Map<string, { slug: string; name: string }>();
    for (const { id, data, slug, status } of all(type)) {
      if (status === "archived" || !slug) continue;
      const name = text(data.name) || slug;
      found.set(id, { slug, name });
      const about = tag(
        type === "tags" ? "wp:tag_description" : "wp:category_description",
        data.description,
      );
      terms.push(
        type === "tags"
          ? `<wp:tag><wp:term_id>${terms.length + 2}</wp:term_id>${tag("wp:tag_slug", slug)}${tag("wp:tag_name", name)}${about}</wp:tag>`
          : `<wp:category><wp:term_id>${terms.length + 2}</wp:term_id>${tag("wp:category_nicename", slug)}${tag("wp:category_parent", "")}${tag("wp:cat_name", name)}${about}</wp:category>`,
      );
    }
    return found;
  };
  const categories = termsOf("categories");
  const tags = termsOf("tags");

  // ---- Comments, by the page they're under.
  const comments = new Map<string, string[]>();
  let commentCount = 0;
  if (broker.comments.settings()) {
    const written = (["published", "waiting"] as const).flatMap((status) =>
      status === "waiting" && !broker.comments.looksAfter(me)
        ? []
        : broker.comments.find(me, {
            query: { status },
            oldest: true,
            limit: Number.POSITIVE_INFINITY,
          }),
    );
    const known = new Map(written.map((c, i) => [c.id, i + 1]));
    for (const c of written) {
      commentCount++;
      const { utc, here } = dates(c.publishedAt);
      const xml = `<wp:comment><wp:comment_id>${known.get(c.id)}</wp:comment_id>${tag("wp:comment_author", escapeHtml(c.name || (c.role ? "Author" : "Anonymous")))}${tag("wp:comment_author_email", addresses.comments.get(c.id))}<wp:comment_author_url></wp:comment_author_url>${tag("wp:comment_author_IP", "")}${tag("wp:comment_date", here)}${tag("wp:comment_date_gmt", utc)}${tag("wp:comment_content", escapeHtml(c.text))}${tag("wp:comment_approved", c.status === "published" ? "1" : "0")}${tag("wp:comment_type", "comment")}<wp:comment_parent>${known.get(c.replyTo ?? "") ?? 0}</wp:comment_parent><wp:comment_user_id>0</wp:comment_user_id></wp:comment>`;
      comments.set(c.doc, [...(comments.get(c.doc) ?? []), xml]);
    }
  } else notes.push("Comments are turned off here, so none are in the file.");

  // ---- Posts, pages and what else the site has.
  const names = new Map<string, string>();
  const nameOf = (id: string): string => {
    const known = names.get(id);
    if (known !== undefined) return known;
    let name = "";
    try {
      const { type, data } = broker.get(me, id, { drafts: true });
      name = text(data[broker.types[type]?.titleField ?? "title"]);
    } catch {
      // It was deleted, or isn't theirs to see.
    }
    names.set(id, name);
    return name;
  };
  const warned = new Map<string, number>();
  const warn = (message: string) => warned.set(message, (warned.get(message) ?? 0) + 1);
  const drawn = (value: unknown) =>
    docToBlocks(value as PMNode, { image: absolute, link: absolute, warn });

  /** A field of the site's own, as WordPress keeps it: a name and some text. */
  const fieldText = (def: FieldDef, value: unknown): string => {
    if (value === null || value === undefined || value === "") return "";
    if (def.kind === "richText")
      return (value as PMNode).type === "doc"
        ? drawn(value)
            .html.replace(/<!-- \/?wp:.*?-->\n?/g, "")
            .trim()
        : "";
    if (def.kind === "boolean") return value ? "1" : "";
    if (def.kind === "json") return JSON.stringify(value);
    const list = Array.isArray(value) ? value : [value];
    const said = list
      .map((one) =>
        def.kind === "media"
          ? (images.get(String(one))?.url ?? "")
          : def.kind === "reference"
            ? nameOf(String(one))
            : String(one),
      )
      .filter(Boolean);
    return Array.isArray(value) ? (said.length ? writePhpList(said) : "") : (said[0] ?? "");
  };

  // The order someone gave all of each type. Ids are the same nowhere else.
  const order = new Map(
    [...kinds.keys()].flatMap((type) =>
      broker.order.get(me, type).map((id, i) => [id, i + 1] as const),
    ),
  );
  const items: string[] = [];
  const counts = { posts: 0, pages: 0, others: 0 };
  let changed = 0;
  let forMembers = 0;
  let sensitive = 0;
  // WordPress would put the address of the page above in front of theirs.
  let under = 0;
  for (const [type, { key, def }] of kinds) {
    const titleField = def.titleField ?? "title";
    const bodyField =
      def.fields.body?.kind === "richText"
        ? "body"
        : Object.keys(def.fields).find((name) => def.fields[name]?.kind === "richText");
    const docs = all(type);
    const scheduled = broker.schedule.among(docs.map(({ id }) => id));
    for (const doc of docs) {
      let { data } = doc;
      // What visitors read, not the changes someone is still working on.
      if (doc.status === "published_with_changes") {
        data = broker.get(me, doc.id).data;
        changed++;
      }
      const live = doc.publishedVersionId !== null && doc.status !== "archived";
      const goesLive = scheduled.has(doc.id)
        ? broker.schedule.of(me, doc.id)?.publishAt
        : undefined;
      const open = doc.audience === "everyone";
      if (live && !open) forMembers++;
      const status = live ? (open ? "publish" : "private") : goesLive && open ? "future" : "draft";
      const number = numberOf(doc.id);
      const slug = doc.slug ?? text(data.slug);
      const path = def.route ? prefixOf(broker, me, type, def) : key;
      const { utc, here, at } = dates(
        (!live && goesLive) || text(data.publishedAt) || doc.createdAt,
      );
      const edited = dates(doc.editedAt);
      const body = bodyField ? data[bodyField] : undefined;
      const written =
        (body as PMNode | undefined)?.type === "doc" ? drawn(body) : { html: "", footnotes: [] };
      const cover = ids(data.cover)[0];
      const metas = [
        cover && images.has(cover) ? meta("_thumbnail_id", images.get(cover)?.number) : "",
        written.footnotes.length ? meta("footnotes", JSON.stringify(written.footnotes)) : "",
      ];
      for (const [name, field] of Object.entries(def.fields)) {
        if (name === bodyField || name === titleField) continue;
        if (placed.has(name) && (type === "posts" || type === "pages" || !own(name, field)))
          continue;
        if (field.sensitive) {
          if (data[name] !== undefined && data[name] !== null) sensitive++;
          continue;
        }
        const value = fieldText(field, data[name]);
        if (value) metas.push(meta(searchFields[name] ?? name, value));
      }
      const filed = [
        ...ids(data.categories).map((id) => ["category", categories.get(id)] as const),
        ...ids(data.tags).map((id) => ["post_tag", tags.get(id)] as const),
      ].flatMap(([domain, term]) =>
        term
          ? `<category domain="${domain}" nicename="${xmlText(term.slug)}">${cdata(term.name)}</category>`
          : [],
      );
      if (type === "pages" && ids(data.parent).length) under++;
      const link = slug && status === "publish" ? `${root}/${path ? `${path}/` : ""}${slug}/` : "";
      items.push(
        `<item><title>${cdata(plain(data[titleField]))}</title><link>${xmlText(link || `${root}/?p=${number}`)}</link><pubDate>${new Date(at).toUTCString()}</pubDate>${tag("dc:creator", writer(doc.createdBy).login)}<guid isPermaLink="false">${xmlText(`${root}/?p=${number}`)}</guid><description></description>${tag("content:encoded", written.html)}${tag("excerpt:encoded", plain(data.excerpt))}<wp:post_id>${number}</wp:post_id>${tag("wp:post_date", here)}${tag("wp:post_date_gmt", utc)}${tag("wp:post_modified", edited.here)}${tag("wp:post_modified_gmt", edited.utc)}${tag("wp:comment_status", broker.comments.isOn(type) && !broker.comments.isClosed(doc.id) ? "open" : "closed")}${tag("wp:ping_status", "closed")}${tag("wp:post_name", slug)}${tag("wp:status", status)}<wp:post_parent>0</wp:post_parent><wp:menu_order>${order.get(doc.id) ?? 0}</wp:menu_order>${tag("wp:post_type", key)}${tag("wp:post_password", "")}<wp:is_sticky>${data.featured === true && type === "posts" ? 1 : 0}</wp:is_sticky>${filed.join("")}${metas.join("")}${(comments.get(doc.id) ?? []).join("")}</item>`,
      );
      counts[type === "posts" || type === "pages" ? type : "others"]++;
    }
  }

  // ---- Menus. WordPress keeps each line of one as an item of its own.
  const menuItems: string[] = [];
  for (const { data, slug } of all("menus")) {
    if (!slug || !Array.isArray(data.items)) continue;
    const name = text(data.name) || slug;
    terms.push(
      `<wp:term><wp:term_id>${terms.length + 2}</wp:term_id>${tag("wp:term_taxonomy", "nav_menu")}${tag("wp:term_slug", slug)}${tag("wp:term_parent", "")}${tag("wp:term_name", name)}</wp:term>`,
    );
    let place = 0;
    const add = (lines: unknown[], parent: number, depth = 0) => {
      for (const line of lines as { label?: unknown; url?: unknown; children?: unknown }[]) {
        if (typeof line?.label !== "string") continue;
        const number = ++last;
        const now = clock(Date.now());
        menuItems.push(
          `<item><title>${cdata(plain(line.label))}</title><link>${xmlText(`${root}/?p=${number}`)}</link><guid isPermaLink="false">${xmlText(`${root}/?p=${number}`)}</guid><description></description>${tag("content:encoded", "")}${tag("excerpt:encoded", "")}<wp:post_id>${number}</wp:post_id>${tag("wp:post_date", now)}${tag("wp:post_date_gmt", now)}${tag("wp:comment_status", "closed")}${tag("wp:ping_status", "closed")}${tag("wp:post_name", `${slug}-${number}`)}${tag("wp:status", "publish")}<wp:post_parent>0</wp:post_parent><wp:menu_order>${++place}</wp:menu_order>${tag("wp:post_type", "nav_menu_item")}${tag("wp:post_password", "")}<wp:is_sticky>0</wp:is_sticky><category domain="nav_menu" nicename="${xmlText(slug)}">${cdata(name)}</category>${meta("_menu_item_type", "custom")}${meta("_menu_item_menu_item_parent", parent)}${meta("_menu_item_object_id", number)}${meta("_menu_item_object", "custom")}${meta("_menu_item_target", "")}${meta("_menu_item_classes", 'a:1:{i:0;s:0:"";}')}${meta("_menu_item_xfn", "")}${meta("_menu_item_url", text(line.url) || "#")}</item>`,
        );
        if (Array.isArray(line.children) && depth < 5) add(line.children, number, depth + 1);
      }
    };
    add(data.items, 0);
  }

  // ---- What to tell its owner.
  if (forMembers)
    notes.push(
      `${words(forMembers, "item was", "items were")} only for members or your team. In WordPress, ${forMembers === 1 ? "it's" : "they're"} private, so only its editors can read ${forMembers === 1 ? "it" : "them"}.`,
    );
  if (under)
    notes.push(
      `${words(under, "page is", "pages are")} under another page here. In WordPress, ${under === 1 ? "it stands on its own, so its address stays" : "they stand on their own, so their addresses stay"} the same.`,
    );
  if (changed)
    notes.push(
      `${words(changed, "live item has", "live items have")} changes that aren't published. The file has what visitors read now.`,
    );
  if (sensitive)
    notes.push(
      `${words(sensitive, "field marked as sensitive stays", "fields marked as sensitive stay")} here, because WordPress would keep ${sensitive === 1 ? "it" : "them"} with the text.`,
    );
  for (const [message, n] of warned) notes.push(`In ${words(n, "place", "places")}, ${message}.`);

  // ---- What to set in WordPress, so addresses stay the same.
  const posts = prefixOf(broker, me, "posts", kinds.get("posts")?.def);
  const steps: WordPressStep[] = [
    {
      where: "Settings → Permalinks",
      what: "Custom structure",
      value: `/${posts ? `${posts}/` : ""}%postname%/`,
    },
    ...(["categories", "tags"] as const).flatMap((type) => {
      const value = prefixOf(broker, me, type, broker.types[type]);
      return value
        ? [
            {
              where: "Settings → Permalinks",
              what: type === "tags" ? "Tag base" : "Category base",
              value,
            },
          ]
        : [];
    }),
    { where: "Settings → General", what: "Site Title", value: text(site.title) },
    { where: "Settings → General", what: "Tagline", value: text(site.tagline) },
    { where: "Settings → General", what: "Timezone", value: zone },
  ];
  const home = ids(site.homePage)[0];
  if (home) steps.push({ where: "Settings → Reading", what: "Homepage", value: nameOf(home) });

  const channel = [
    `<title>${xmlText(site.title)}</title><link>${xmlText(root)}</link><description>${xmlText(site.tagline)}</description><language>${xmlText(broker.defaultLocale)}</language>`,
    "<wp:wxr_version>1.2</wp:wxr_version>",
    `<wp:base_site_url>${xmlText(root)}</wp:base_site_url><wp:base_blog_url>${xmlText(root)}</wp:base_blog_url>`,
    ...[...people.values()].map(
      ({ login, name, email, number }) =>
        `<wp:author><wp:author_id>${number}</wp:author_id>${tag("wp:author_login", login)}${tag("wp:author_email", email)}${tag("wp:author_display_name", name)}${tag("wp:author_first_name", "")}${tag("wp:author_last_name", "")}</wp:author>`,
    ),
    ...terms,
    ...imageItems,
    ...items,
    ...menuItems,
  ];
  const others = [...kinds].filter(([type]) => type !== "posts" && type !== "pages");
  return {
    xml: `<?xml version="1.0" encoding="UTF-8" ?>\n<!-- Made by ContentFlurry, for WordPress: Tools → Import → WordPress. -->\n<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wfw="http://wellformedweb.org/CommentAPI/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">\n<channel>\n${channel.join("\n")}\n</channel>\n</rss>\n`,
    plugin: counts.others
      ? pluginFor(
          others.map(([type, { key, def }]) => ({
            key,
            ...broker.kinds.called(type),
            open: Boolean(def.route),
            path: def.route ? prefixOf(broker, me, type, def) : "",
          })),
        )
      : null,
    counts: {
      ...counts,
      categories: categories.size,
      tags: tags.size,
      images: images.size,
      comments: commentCount,
    },
    steps: steps.filter(({ value }) => value),
    notes,
  };
}

/** Whether a type that isn't a post uses this name for something else than WordPress would. */
const own = (name: string, { kind }: FieldDef): boolean =>
  ({
    title: false,
    name: kind !== "text",
    slug: false,
    body: kind !== "richText",
    excerpt: kind !== "text",
    cover: kind !== "media",
    publishedAt: kind !== "datetime",
    categories: true,
    tags: true,
    parent: true,
  })[name] ?? true;

/** The part of an address before the slug, such as `blog`, or "" at the top. */
function prefixOf(broker: Broker, me: Principal, type: string, def?: ContentType): string {
  const chosen = broker.addresses.find(me).find((one) => one.type === type)?.prefix;
  return (chosen ?? def?.route?.replace(/:slug$/, "") ?? "").replace(/^\/+|\/+$/g, "");
}

const php = (value: string): string => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

/** WordPress skips what it has no type for, and only code can add one. */
function pluginFor(
  types: { key: string; one: string; many: string; open: boolean; path: string }[],
): string {
  return `<?php
/**
 * Plugin Name: Content types from ContentFlurry
 * Description: Adds the content types your ContentFlurry site had. Keep it turned on: without it, WordPress hides what is in them.
 * Version: 1.0.0
 * License: MIT
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function contentflurry_add_types() {
	$supports = array( 'title', 'editor', 'excerpt', 'author', 'thumbnail', 'comments', 'revisions', 'custom-fields' );
${types
  .map(
    ({ key, one, many, open, path }) => `	register_post_type(
		${php(key)},
		array(
			'labels'       => array( 'name' => ${php(many)}, 'singular_name' => ${php(one)} ),
			'public'       => ${open},
			'show_ui'      => true,
			'show_in_rest' => true,
			'taxonomies'   => array( 'category', 'post_tag' ),
			'rewrite'      => ${open ? `array( 'slug' => ${php(path || key)}, 'with_front' => false )` : "false"},
			'supports'     => $supports,
		)
	);`,
  )
  .join("\n")}
}
add_action( 'init', 'contentflurry_add_types' );

register_activation_hook(
	__FILE__,
	function () {
		contentflurry_add_types();
		flush_rewrite_rules();
	}
);
`;
}
