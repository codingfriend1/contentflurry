import { ContentFlurryError, typeName } from "@contentflurry/core";
import { htmlToText } from "@contentflurry/text";
import { Parser } from "htmlparser2";
import { isMarkdown, rawToHtml } from "./classic.ts";
import type { Fetcher } from "./fetch.ts";
import { readPhp, writePhpList } from "./php.ts";
import {
  hasPage,
  type OldField,
  type WordPressSite,
  type WpComment,
  type WpItem,
  type WpKind,
  type WpMedia,
  type WpUser,
  workings,
} from "./wordpress.ts";
import { zoneFrom } from "./zone.ts";

/** A file from WordPress's own Tools → Export. A large site's can come in parts. */
export interface ExportFile {
  name: string;
  bytes: Uint8Array;
}

/** Elements with others inside them. */
const groups = new Set([
  "rss",
  "channel",
  "image",
  "item",
  "wp:author",
  "wp:category",
  "wp:tag",
  "wp:term",
  "wp:postmeta",
  "wp:termmeta",
  "wp:comment",
  "wp:commentmeta",
]);
/**
 * What's read. An export also has the IP address of everyone who commented, and the username and
 * email address of everyone with an account. Those aren't here, so they never get further than the file. `dc:creator` is a username, and only used to find who wrote what.
 */
const taken = new Set([
  "title",
  "link",
  "description",
  "category",
  "dc:creator",
  "content:encoded",
  "excerpt:encoded",
  "wp:base_blog_url",
  "wp:author_id",
  "wp:author_login",
  "wp:author_display_name",
  "wp:term_id",
  "wp:category_nicename",
  "wp:category_parent",
  "wp:cat_name",
  "wp:category_description",
  "wp:term_taxonomy",
  "wp:term_slug",
  "wp:term_name",
  "wp:term_description",
  "wp:tag_slug",
  "wp:tag_name",
  "wp:tag_description",
  "wp:post_id",
  "wp:post_date",
  "wp:post_date_gmt",
  "wp:post_modified",
  "wp:post_modified_gmt",
  "wp:comment_status",
  "wp:post_name",
  "wp:status",
  "wp:post_parent",
  "wp:menu_order",
  "wp:post_type",
  "wp:post_password",
  "wp:attachment_url",
  "wp:meta_key",
  "wp:meta_value",
  "wp:comment_id",
  "wp:comment_author",
  "wp:comment_author_email",
  "wp:comment_date",
  "wp:comment_date_gmt",
  "wp:comment_content",
  "wp:comment_approved",
  "wp:comment_type",
  "wp:comment_parent",
  "wp:comment_user_id",
]);

interface Group {
  text: Record<string, string>;
  inside: Record<string, Group[]>;
  /** The categories and tags of a post. */
  terms: { kind: string; slug: string; name: string }[];
}

/** Ways WordPress and translation plugins group things that aren't for visitors. */
const quietTerms =
  /^(category|post_tag|post_format|nav_menu|link_category|language|.*translations?|wp_.*)$/;

/** Read a WordPress site from the files its owner exported, including what was never published. */
export function readExport(files: readonly ExportFile[], get: Fetcher): WordPressSite {
  const channels = files.map(readFile);
  const first = channels[0];
  if (!first) throw refused("Nothing", "no file was chosen");
  const root = addressOf(first);
  channels.forEach((channel, i) => {
    if (addressOf(channel) !== root)
      throw refused(files[i]?.name ?? "", `it's from another site, ${addressOf(channel)}`);
  });
  const all = (name: string) => channels.flatMap((c) => c.inside[name] ?? []);
  const items = all("item");
  const notes: string[] = [];

  // ---- People, by the name they show.
  const people = new Map<string, WpUser>();
  for (const { text } of all("wp:author"))
    people.set(text["wp:author_login"] ?? "", {
      id: Number(text["wp:author_id"]),
      name: text["wp:author_display_name"] ?? "",
    });

  // ---- Categories and tags. A file with only some of the site names them on each post instead.
  /** A category's or tag's own fields, as a plugin or theme kept them. */
  const termFields = (term: Group) => {
    const fields: Record<string, string> = Object.create(null);
    for (const { text } of term.inside["wp:termmeta"] ?? [])
      fields[text["wp:meta_key"] ?? ""] ??= text["wp:meta_value"] ?? "";
    return Object.keys(fields).length ? { fields } : {};
  };
  const categories = new Map<string, WpItem>();
  for (const term of all("wp:category")) {
    const { text } = term;
    const slug = text["wp:category_nicename"] ?? "";
    const parent = categories.get(text["wp:category_parent"] ?? "");
    categories.set(slug, {
      id: Number(text["wp:term_id"]) || slug,
      slug,
      name: text["wp:cat_name"] ?? slug,
      description: text["wp:category_description"] ?? "",
      link: parent ? `${parent.link}${slug}/` : `${root}/category/${slug}/`,
      ...(parent ? { parent: Number(parent.id) } : {}),
      ...termFields(term),
    });
  }
  const tags = new Map<string, WpItem>();
  const tag = (slug: string, name = slug, id: number | string = slug, more: Partial<WpItem> = {}) =>
    tags.set(slug, { id, slug, name, link: `${root}/tag/${slug}/`, ...more });
  for (const term of all("wp:tag")) {
    const { text } = term;
    const description = text["wp:tag_description"] ?? "";
    tag(text["wp:tag_slug"] ?? "", text["wp:tag_name"], Number(text["wp:term_id"]) || undefined, {
      ...(description ? { description } : {}),
      ...termFields(term),
    });
  }
  for (const { text, terms } of items)
    if (!workings.test(text["wp:post_type"] ?? ""))
      for (const { kind, slug, name } of terms) {
        if (kind === "category" && !categories.has(slug))
          categories.set(slug, { id: slug, slug, name, link: `${root}/category/${slug}/` });
        if (kind === "post_tag" && !tags.has(slug)) tag(slug, name);
      }

  // ---- What else things were sorted by, such as genres, also those nothing was put in yet.
  const sorted: Record<string, WpItem[]> = Object.create(null);
  const sort = (kind: string, slug: string, name: string, about = "") => {
    if (!kind || !slug || quietTerms.test(kind)) return;
    sorted[kind] ??= [];
    const known = sorted[kind];
    if (known.some((one) => one.slug === slug)) return;
    known.push({
      id: slug,
      slug,
      name,
      title: { rendered: name },
      excerpt: { rendered: about },
      // The file doesn't say where its page was.
      link: "",
    });
  };
  for (const { text } of all("wp:term"))
    sort(
      text["wp:term_taxonomy"] ?? "",
      text["wp:term_slug"] ?? "",
      text["wp:term_name"] ?? "",
      text["wp:term_description"],
    );
  for (const { terms } of items) for (const { kind, slug, name } of terms) sort(kind, slug, name);

  // ---- Pictures and other files.
  const media = new Map<number, WpMedia & { parent: number; order: number }>();
  for (const item of items) {
    const url = item.text["wp:attachment_url"];
    if (item.text["wp:post_type"] !== "attachment" || !url) continue;
    const ending = /\.(jpe?g|png|gif|webp|avif|svg)$/i.exec(url.split("?")[0] ?? "")?.[1];
    const folder = url.slice(0, url.lastIndexOf("/") + 1);
    // PHP's own way of writing a list. Only the names of the picture's other sizes are wanted.
    const sizes = [...(meta(item, "_wp_attachment_metadata") ?? "").matchAll(sizeNames)].map(
      (m) => folder + (m[1] ?? "").split("/").pop(),
    );
    const id = Number(item.text["wp:post_id"]);
    media.set(id, {
      id,
      source_url: url,
      mime_type: ending ? `image/${ending.toLowerCase().replace("jpg", "jpeg")}` : "other",
      alt_text: meta(item, "_wp_attachment_image_alt") ?? "",
      media_details: {
        sizes: Object.fromEntries(sizes.map((source_url) => [source_url, { source_url }])),
      },
      parent: Number(item.text["wp:post_parent"]),
      order: Number(item.text["wp:menu_order"]),
    });
  }
  const attached = new Map<number, number[]>();
  for (const m of [...media.values()].sort((a, b) => a.order - b.order || a.id - b.id))
    if (m.mime_type.startsWith("image/"))
      attached.set(m.parent, [...(attached.get(m.parent) ?? []), m.id]);
  const reusable = new Map(
    items
      .filter((item) => item.text["wp:post_type"] === "wp_block")
      .map((item) => [Number(item.text["wp:post_id"]), item.text["content:encoded"] ?? ""]),
  );

  // ---- Custom fields made with Advanced Custom Fields, which the file describes if it has everything.
  const described = new Map<string, OldField>();
  for (const { text } of items) {
    if (text["wp:post_type"] !== "acf-field") continue;
    const about = readPhp(text["content:encoded"] ?? "");
    if (!(about instanceof Map)) continue;
    const kind = String(about.get("type") ?? "");
    const choices = about.get("choices");
    described.set(text["wp:post_name"] ?? "", {
      kind,
      label: htmlToText(text.title ?? ""),
      ...(choices instanceof Map
        ? { choices: Object.fromEntries([...choices].map(([id, words]) => [id, String(words)])) }
        : {}),
      ...(kind === "checkbox" || about.get("multiple") ? { many: true } : {}),
    });
  }
  const oldFields: Record<string, OldField> = Object.create(null);
  const fieldsOn = (item: Group) => {
    const fields: Record<string, string> = Object.create(null);
    for (const { text } of item.inside["wp:postmeta"] ?? [])
      fields[text["wp:meta_key"] ?? ""] ??= text["wp:meta_value"] ?? "";
    // Beside `subtitle`, that plugin keeps `_subtitle`, with the number of the field's description.
    for (const [key, value] of Object.entries(fields))
      if (key.startsWith("_") && value.startsWith("field_"))
        oldFields[key.slice(1)] ??= described.get(value) ?? {};
    // A way of grouping that a plugin or theme added, such as genres.
    const groups = new Map<string, string[]>();
    for (const { kind, name } of item.terms)
      if (!quietTerms.test(kind)) groups.set(kind, [...(groups.get(kind) ?? []), name]);
    for (const [kind, names] of groups) {
      fields[kind] = writePhpList(names);
      oldFields[kind] ??= {};
    }
    return fields;
  };

  // ---- Posts and pages.
  let trashed = 0;
  let marked = 0;
  const held = new Map<string, number>();
  const comments: WpComment[] = [];
  const seen = new Set<number>();
  const read = (type: string, says = notes): WpItem[] => {
    // The order someone gave them by hand. That of posts is the site's own (D-197).
    const byHand =
      type !== "post" &&
      items.some(
        ({ text }) => text["wp:post_type"] === type && Number(text["wp:menu_order"] ?? 0) !== 0,
      );
    if (byHand) oldFields[orderField] ??= { kind: "number", label: "Order" };
    return items.flatMap((item) => {
      const { text } = item;
      const id = Number(text["wp:post_id"]);
      if (text["wp:post_type"] !== type || !id || seen.has(id)) return [];
      if (text["wp:status"] === "trash") {
        trashed++;
        return [];
      }
      if (text["wp:status"] === "auto-draft") return [];
      seen.add(id);
      // Anyone could read a page with a password here, since there's no such thing on this site.
      const status = text["wp:post_password"] ? "password" : (text["wp:status"] ?? "draft");
      if (says === notes && isMarkdown(text["content:encoded"] ?? "")) marked++;
      if (status !== "publish" && says === notes) held.set(status, (held.get(status) ?? 0) + 1);
      const title = htmlToText(text.title ?? "");
      comments.push(...commentsOn(id, item));
      const author = people.get(text["dc:creator"] ?? "")?.id;
      const of = (kind: string, known: Map<string, WpItem>) =>
        item.terms.flatMap((t) => (t.kind === kind ? (known.get(t.slug)?.id ?? []) : []));
      return {
        id,
        // Something never published has no address yet. WordPress links to it by number.
        link: /[?&](p|page_id)=\d/.test(text.link ?? "") ? "" : (text.link ?? ""),
        slug: text["wp:post_name"] || title.slice(0, 80) || "",
        status,
        title: { rendered: text.title ?? "" },
        content: {
          rendered: rawToHtml(text["content:encoded"] ?? "", {
            picture: (n) => {
              const m = media.get(n);
              return m && { url: m.source_url, alt: m.alt_text ?? "" };
            },
            attached: attached.get(id) ?? [],
            reusable: (n) => reusable.get(n),
            footnotes: footnotesOf(item),
            warn: (message) => says.push(`“${title || "Untitled"}”: ${message}`),
          }),
        },
        excerpt: { rendered: text["excerpt:encoded"] ?? "" },
        ...dates(text["wp:post_date"], text["wp:post_date_gmt"]),
        ...modified(text["wp:post_modified_gmt"]),
        featured_media: Number(meta(item, "_thumbnail_id")) || 0,
        categories: of("category", categories),
        tags: of("post_tag", tags),
        parent: Number(text["wp:post_parent"]),
        ...(author ? { author } : {}),
        comment_status: text["wp:comment_status"] ?? "open",
        ...(type === "post" ? { menu_order: Number(text["wp:menu_order"] ?? 0) || 0 } : {}),
        fields: {
          ...fieldsOn(item),
          ...(byHand ? { [orderField]: text["wp:menu_order"] ?? "0" } : {}),
        },
      };
    });
  };
  const posts = read("post");
  const pages = read("page");
  const types = new Set(items.map(({ text }) => text["wp:post_type"] ?? ""));
  const kinds = [...types]
    .filter((type) => type && type !== "post" && type !== "page" && !workings.test(type))
    .map((type): WpKind => {
      const says: string[] = [];
      const items = read(type, says);
      const wanted = items.some((item) => item.status === "publish" && hasPage(item));
      return { type, label: typeName(type), items, wanted, notes: says };
    })
    .filter((kind) => kind.items.length);
  if (!posts.length && !pages.length && !media.size && !kinds.length)
    throw refused(files.map((f) => f.name).join(", "), "it has no posts, pages or images in it");

  const heldTotal = [...held.values()].reduce((a, b) => a + b, 0);
  if (heldTotal)
    notes.unshift(
      `${some(heldTotal, "post or page wasn't", "posts and pages weren't")} public on the old site: ${[
        ...held,
      ]
        .map(([status, n]) => `${n} ${statusWords[status] ?? `marked “${status}”`}`)
        .join(
          ", ",
        )}. ${held.has("private") ? "The private ones are set to “Only my team”, and any others are drafts." : "Each is a draft here."}`,
    );
  if (marked)
    notes.push(
      `${some(marked, "post or page was", "posts and pages were")} written in Markdown, so ${marked === 1 ? "it has" : "they have"} the headings, links and footnotes ${marked === 1 ? "its" : "their"} signs stood for.`,
    );
  if (trashed)
    notes.push(`${some(trashed, "item", "items")} in the old site's trash stayed behind.`);
  const channel = first.text;
  const timezone = zoneFrom(
    items.flatMap(({ text }) =>
      ["wp:post_date", "wp:post_modified"].flatMap((name) => {
        const here = written(text[name]);
        const utc = written(text[`${name}_gmt`]);
        return here && utc && text["wp:post_type"] !== "attachment" ? { here, utc } : [];
      }),
    ),
  );
  return {
    root,
    title: htmlToText(channel.title ?? ""),
    tagline: htmlToText(channel.description ?? ""),
    ...(timezone ? { timezone, zoneGuessed: true } : {}),
    categories: [...categories.values()],
    tags: [...tags.values()],
    pages,
    posts,
    kinds,
    media: [...media.values()],
    users: [...people.values()],
    comments: async () => comments,
    home: async () => {
      try {
        return await get(`${root}/`, { maxBytes: 2 * 1024 * 1024 });
      } catch {
        return null;
      }
    },
    oldFields,
    groups: sorted,
    complete: true,
    notes,
  };
}

/** What WordPress calls the place someone gave a page among the others. */
const orderField = "menu_order";

const statusWords: Record<string, string> = {
  draft: "not finished",
  pending: "waiting for review",
  future: "scheduled",
  private: "private",
  password: "behind a password",
};

const sizeNames = /s:(?:4:"file"|14:"original_image");s:\d+:"([^"]+)"/g;

const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const refused = (name: string, reason: string) =>
  new ContentFlurryError("CF-IMP004", { name, reason });

function addressOf(channel: Group): string {
  const address = (channel.text["wp:base_blog_url"] || channel.text.link || "").trim();
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address))
    throw refused("This file", "it doesn't say which site it's from");
  return new URL(address).toString().replace(/\/+$/, "");
}

const meta = (item: Group, key: string): string | undefined =>
  item.inside["wp:postmeta"]?.find((m) => m.text["wp:meta_key"] === key)?.text["wp:meta_value"];

/** A date as WordPress's API writes it. One that was never set is all zeros. */
const written = (d = "") =>
  /^[1-9]\d{3}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(d) ? d.replace(" ", "T") : undefined;

const modified = (gmt?: string): { modified_gmt?: string } => {
  const at = written(gmt);
  return at ? { modified_gmt: at } : {};
};

function dates(local?: string, gmt?: string): { date?: string; date_gmt?: string } {
  const date = written(local);
  // A site that had its times moved can be missing this one.
  const date_gmt = written(gmt) ?? date;
  return { ...(date ? { date } : {}), ...(date_gmt ? { date_gmt } : {}) };
}

function footnotesOf(item: Group): { id: string; content: string }[] {
  try {
    const notes: unknown = JSON.parse(meta(item, "footnotes") ?? "[]");
    return Array.isArray(notes)
      ? notes.map((n) => ({ id: String(n?.id ?? ""), content: String(n?.content ?? "") }))
      : [];
  } catch {
    return [];
  }
}

/** Approved ones and those still waiting. What someone there threw away stays behind. */
function commentsOn(post: number, item: Group): WpComment[] {
  return (item.inside["wp:comment"] ?? []).flatMap(({ text }) => {
    const approved = text["wp:comment_approved"];
    if (approved !== "1" && approved !== "0") return [];
    return {
      id: Number(text["wp:comment_id"]),
      post,
      parent: Number(text["wp:comment_parent"]),
      author: Number(text["wp:comment_user_id"]),
      author_name: text["wp:comment_author"] ?? "",
      author_email: text["wp:comment_author_email"] ?? "",
      ...dates(text["wp:comment_date"], text["wp:comment_date_gmt"]),
      content: {
        rendered: (text["wp:comment_content"] ?? "")
          .replace(/\r\n?/g, "\n")
          .replace(/\n{2,}/g, "</p>")
          .replaceAll("\n", "<br>"),
      },
      type: text["wp:comment_type"] || "comment",
      status: approved === "1" ? "approved" : "hold",
    };
  });
}

function readFile({ name, bytes }: ExportFile): Group {
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 4000));
  if (!start.includes("<rss") || !start.includes("wordpress.org/export/"))
    throw refused(name, whatItIs(name, start));
  let text: string;
  try {
    text = new TextDecoder(/^[^<]{0,9}<\?xml[^>]*encoding="([\w-]+)"/.exec(start)?.[1]).decode(
      bytes,
    );
  } catch {
    text = new TextDecoder().decode(bytes);
  }
  // A server that runs out of time sends what it has. Half a site would look like all of it.
  if (!/<\/rss>\s*$/.test(text.slice(-1000)))
    throw refused(name, "it stops in the middle, so part of your site is missing");
  const top: Group = { text: {}, inside: {}, terms: [] };
  const open: Group[] = [top];
  let field = "";
  let value: string[] = [];
  let term: Record<string, string> = {};
  const parser = new Parser(
    {
      onopentag(tag, attribs) {
        const parent = open.at(-1) as Group;
        if (groups.has(tag)) {
          const group: Group = { text: {}, inside: {}, terms: [] };
          const list = parent.inside[tag] ?? [];
          list.push(group);
          parent.inside[tag] = list;
          open.push(group);
        } else if (taken.has(tag)) {
          field = tag;
          value = [];
          term = attribs;
        }
      },
      ontext(data) {
        if (field) value.push(data);
      },
      onclosetag(tag) {
        if (groups.has(tag)) open.pop();
        else if (tag === field) {
          const group = open.at(-1) as Group;
          const said = value.join("");
          if (field === "category")
            group.terms.push({ kind: term.domain ?? "", slug: term.nicename ?? "", name: said });
          else group.text[field] = said;
          field = "";
        }
      },
    },
    { xmlMode: true },
  );
  parser.end(text);
  const channel = top.inside.rss?.[0]?.inside.channel?.[0];
  if (!channel) throw refused(name, "it has no site in it");
  return channel;
}

function whatItIs(name: string, start: string): string {
  if (/\.wpress$/i.test(name))
    return "it's a backup from All-in-One WP Migration, which only that plugin can open";
  if (start.startsWith("PK") || start.startsWith("\x1f\x8b"))
    return "it's a compressed folder. Open it first, then choose the .xml files inside";
  if (/\.sql$/i.test(name)) return "it's a copy of the database";
  if (/\.csv$/i.test(name))
    return "it's a spreadsheet, which leaves out much of a site. A list of subscribers goes under Audience → Subscribers";
  return "it isn't WordPress's own export file";
}
