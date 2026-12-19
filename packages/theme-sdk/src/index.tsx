import type { Content } from "@contentflurry/schema/content";
import { videoEmbed, videoPage, videoPlayer, videoProviders } from "@contentflurry/schema/video";

export type { Content, ContentOf, FindOptions, Item } from "@contentflurry/schema/content";
/** An amount from a money field for people to read: `formatMoney(1250, "USD")` → `$12.50`. */
export { formatMoney } from "@contentflurry/schema/money";

import { type ComponentChildren, h, type VNode } from "preact";

// Runs inside the theme sandbox: no Node APIs, and only imports the renderer puts there.

export interface DocData {
  id: string;
  type: string;
  slug: string | null;
  url: string | null;
  /**
   * When what it says last changed, as an ISO time, such as for “Updated 3 May”. Publishing alone
   * doesn't change it. An import keeps the old site's.
   */
  editedAt: string;
  data: Record<string, unknown>;
  /** How many words its rich text has. Only when a query's `fields` asks for `"words"`. */
  words?: number;
  /** Its first words as plain text, about 300 characters. Only when `fields` asks for `"summary"`. */
  summary?: string;
  /** The addresses of its embeds, such as videos, in order. Only when `fields` asks for `"embeds"`. */
  embeds?: string[];
}

export interface MediaData {
  id: string;
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
  mime: string;
  /** Smaller copies and the original for `<img srcset>`, or "" when there are none. */
  srcset: string;
}

/** A comment under a page. Show `text` as text: it's whatever a reader typed. */
export interface CommentData {
  id: string;
  /** What its writer chose to be called, or "" when they didn't say. */
  name: string;
  text: string;
  at: string;
  /** From someone who runs the site. */
  staff: boolean;
  /** What they are to this page: its author, an editor, or someone else on the team. Null for readers. */
  role: "author" | "editor" | "team" | null;
  /** Its writer changed it after others could read it. */
  edited: boolean;
  /** Gone, and only here because others answered it. */
  removed: boolean;
}

export interface CommentsData {
  count: number;
  /** Whether new ones can be written. False on a site exported as files. */
  open: boolean;
  /** Oldest first, each with its answers. */
  threads: (CommentData & { replies: CommentData[] })[];
}

/**
 * What items have to have: a value in an indexed field, the id of an item they link to, or what that
 * item has to have, such as `{ categories: { slug: "dinner" } }`.
 */
export interface QueryWhere {
  [field: string]: string | number | boolean | QueryWhere;
}

export interface QueryOptions {
  where?: QueryWhere;
  /**
   * By an indexed field, such as `publishedAt`. Or by what they're filed under, in the order the owner
   * put them: `where: { categories: doc.id }, orderBy: ["categories", "asc"]`, and `"desc"` for the
   * reverse. What has no place in that order yet comes after it, oldest first. Posts by `"postOrder"`
   * follow the order the owner gave all posts on the Posts page, with those not placed yet first,
   * newest first.
   */
  orderBy?: [string, "asc" | "desc"];
  /**
   * What's read most or liked most first, instead of by a field. Those with the same go newest first. It's
   * worked out every ten minutes. Reads are counted once the owner turns that on.
   */
  most?: "read" | "liked";
  limit?: number;
  /**
   * Only these fields in each item's `data`, such as `["categories"]` to count the posts in each. A long
   * list without its texts is much quicker to read. Leave it out for every field.
   *
   * It can also ask for what core works out from the text, so the text needn't come along: `"words"`
   * (for a reading time), `"summary"` (the start as plain text, for when there's no excerpt) and
   * `"embeds"` (the addresses of its videos). They're on the item itself, not in `data`.
   */
  fields?: string[];
}

/** What the theme's `email.tsx` gets, for the email to subscribers about new pages. */
export interface EmailProps {
  ctx: RenderContext;
  /** What's new. Often one, and more when several go out together. */
  posts: DocData[];
  /** The owner's words for the start and the end, or "". */
  opening: string;
  footer: string;
  /** Link to this, so people can stop these emails. If you don't, the site adds a line that does. */
  stopUrl: string;
}

/** How often something was chosen on a page: in all, and each answer, such as `{ total: 3, by: { yes: 3 } }`. */
export interface VotesData {
  total: number;
  by: Record<string, number>;
}

export interface RenderContext {
  path: string;
  locale: string;
  /** Fixed for the whole render; themes can't read the real clock. */
  now: string;
  site: Record<string, unknown>;
  /** The owner's choices for the options this theme declares in theme.json, or their defaults. */
  options: Record<string, string | number | boolean | string[]>;
  /**
   * The site's content, by the name of each kind: `await ctx.content.posts.find({ limit: 5 })`. A verb on
   * a kind acts on one item, and the same verb after `find` on every match.
   */
  content: Content;
  query(type: string, options?: QueryOptions): DocData[];
  get(id: string): DocData | null;
  bySlug(type: string, slug: string): DocData | null;
  /** The items a field links to, such as `ctx.linked(doc, "categories")`, without those that aren't live. */
  linked(doc: DocData, field: string): DocData[];
  /** An image from a media field, e.g. `ctx.media(doc.data.cover)`. */
  media(id: unknown): MediaData | null;
  /** Who a page is by, as they want to be shown, or null to say nothing. */
  author(id: string): { name: string } | null;
  /** The comments under a page, or null when it doesn't take any. `<Comments>` shows them. */
  comments(id: string): CommentsData | null;
  /**
   * What visitors chose on a page with a plugin, such as `ctx.votes(doc.id, "reactions", "heart")`, to show
   * a total beside a title. It's worked out every ten minutes. Null when that plugin isn't on.
   */
  votes(id: string, plugin: string, name: string): VotesData | null;
  /** On the search page (layout `search`): the visitor's words and the matching pages, best first. */
  search?: {
    query: string;
    results: SearchResult[];
    /** No page has every word, so these are the nearest: typos forgiven, or only some of the words. */
    close?: boolean;
    /** The address that shows more results, or null. Give each result the id `result-1`, `result-2`… so it opens at the first new one. */
    more?: string | null;
  };
  /**
   * True when the site is exported as plain files (`contentflurry export`): there's no server, so
   * leave out the search box and forms.
   */
  static: boolean;
  /**
   * Whether the visitor is signed in as a member, never who they are. Null when the site has no
   * members, so there's nothing to sign in to. `/account` is the place to link to either way.
   */
  member: "member" | "guest" | null;
  /**
   * Which of the page's own views was asked for, such as "oldest" at `?view=oldest`, or "". Link to
   * one with `<a href={`${ctx.path}?view=oldest`}>`. It's whatever someone typed, so treat one you
   * don't know like "". There's only "" when `static`.
   */
  view: string;
  /** How many steps of each list to show, by its name, once someone asked for more. For `<ShowMore>`. */
  more: Record<string, number>;
}

export interface SearchResult extends DocData {
  /** A few words around the match. Show it with <Highlight text={…} />. */
  snippet: string;
}

export interface LayoutProps {
  ctx: RenderContext;
  doc: DocData | null;
}

export type Layout = (props: LayoutProps) => VNode | Promise<VNode>;

export interface DocumentProps {
  ctx: RenderContext;
  title: string;
  description?: string;
  children: ComponentChildren;
}

export interface Theme {
  Document: (props: DocumentProps) => VNode;
  /** By content type, plus `home`, `notFound`, an optional `search` (see `ctx.search`), an optional `list` for pages such as `/books` (`ctx.linked(doc, "items")` gives the books, newest first) and an optional `default` for types without their own layout (one made in the admin uses `posts` first). */
  layouts: Partial<Record<string, Layout>> & { home: Layout; notFound: Layout };
  /** Title for the <title> tag. */
  title?: (doc: DocData | null, ctx: RenderContext) => string;
  /**
   * How `<RichText>` draws the blocks `theme.json` declares under `blocks`, by name. One that isn't
   * here is a `<div class="block block-name">`, so a block can be styles alone.
   */
  blocks?: Record<string, ThemeBlockView>;
}

/** Draws one of the theme's own blocks. `children` is a list: one for each thing in the block. */
export type ThemeBlockView = (props: { children: ComponentChildren[] }) => ComponentChildren;

let themeBlocks: Record<string, ThemeBlockView> = {};

export function defineTheme(theme: Theme): Theme {
  themeBlocks = theme.blocks ?? {};
  return theme;
}

interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

const safeHref = (href: unknown): string | undefined =>
  typeof href === "string" && /^(https?:|mailto:|tel:|\/|#)/i.test(href) ? href : undefined;

/** Words that open a note. The browser does it, so it works without a script. */
function Noted({
  note,
  after,
  first,
  children,
}: {
  note: NoteMark;
  after: string;
  first: boolean;
  children: ComponentChildren;
}) {
  const href = safeHref(note.link?.href);
  return (
    <>
      <span class="cf-noted">
        <button type="button" class="cf-note" popovertarget={note.id}>
          {children}
        </button>
        {after}
      </span>
      {first ? (
        <span id={note.id} class="cf-note-card" popover="auto" role="note">
          {note.title ? <strong class="cf-note-title">{note.title}</strong> : null}
          {note.text}
          {href ? (
            <a class="cf-note-link" href={href}>
              {note.link?.text}
            </a>
          ) : null}
        </span>
      ) : null}
    </>
  );
}

interface NoteMark {
  id: string;
  title?: string;
  text: string;
  link?: { href: string; text: string };
  /** How many characters at the end come after the words, such as a comma. */
  after: number;
}

function renderText(node: PMNode, state: RenderState): ComponentChildren {
  const { text = "" } = node;
  const note = node.marks?.find((m) => m.type === "note")?.attrs as NoteMark | undefined;
  const words = text.length - (note?.after ?? 0);
  let out: ComponentChildren = text.slice(0, words);
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case "bold":
        out = <strong>{out}</strong>;
        break;
      case "italic":
        out = <em>{out}</em>;
        break;
      case "underline":
        out = <u>{out}</u>;
        break;
      case "strike":
        out = <s>{out}</s>;
        break;
      case "code":
        out = <code>{out}</code>;
        break;
      case "link": {
        const href = safeHref(mark.attrs?.href);
        // An unsafe link keeps its text but loses the link.
        out = href ? <a href={href}>{out}</a> : <span>{out}</span>;
        break;
      }
    }
  }
  // Core adds these on the way here. The same words again open the same note.
  if (note) {
    const first = !state.noted.has(note.id);
    state.noted.add(note.id);
    return (
      <Noted note={note} after={text.slice(words)} first={first}>
        {out}
      </Noted>
    );
  }
  return out;
}

/**
 * A YouTube or Vimeo video for its address; nothing for other addresses. The page shows a picture to
 * press, and core's script puts the player in its place only then, so nobody's browser asks YouTube
 * or Vimeo for anything before they chose to watch. Without scripts, it opens the video's own page.
 * `poster` is a picture of your own to show until then.
 */
export function Video({
  url,
  title,
  poster,
}: {
  url: string;
  title?: string | undefined;
  poster?: string | undefined;
}): VNode | null {
  const video = videoEmbed(url);
  const player = videoPlayer(url, { play: true });
  const page = videoPage(url);
  if (!video || !player || !page) return null;
  const name = title ?? "Video";
  return (
    <div class="embed embed-video">
      <a href={page} data-play={player} data-title={name}>
        {poster ? <img class="embed-poster" src={poster} alt="" /> : null}
        <span class="embed-play" aria-hidden="true" />
        <span class="embed-title">{name}</span>
        <span class="embed-from">Plays from {videoProviders[video.provider]}</span>
      </a>
    </div>
  );
}

const safeLabel = (label: unknown): string => String(label ?? "").replace(/[^\w-]/g, "");

interface RenderState {
  /** Footnote label → its number, in the order the footnotes are listed. */
  numbers: Map<string, number>;
  /** Labels whose first reference already has its id, so ids stay unique. */
  referenced: Set<string>;
  /** Notes that are on the page already. */
  noted: Set<string>;
  /** Heading ids in document order, from `headings`. */
  headingIds: string[];
  /** 0 while rendering top-level blocks. */
  depth: number;
}

function textOf(node: PMNode): string {
  return node.text ?? (node.content ?? []).map(textOf).join("");
}

export interface Heading {
  level: number;
  text: string;
  /** Anchor id that `RichText` gives the heading, for a table of contents. */
  id: string;
}

/** Top-level headings of a rich text value with their anchor ids, e.g. for a table of contents. */
export function headings(value: unknown): Heading[] {
  const doc = value as PMNode | null | undefined;
  const used = new Set<string>();
  return (doc?.content ?? [])
    .filter((n) => n.type === "heading")
    .map((n) => {
      const text = textOf(n).trim();
      const base =
        text
          .toLowerCase()
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 60) || "section";
      let id = base;
      for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
      used.add(id);
      return { level: Math.min(Math.max(Number(n.attrs?.level) || 2, 2), 6), text, id };
    });
}

export interface MenuItem {
  label: string;
  /** Not there for one that only opens a dropdown. */
  url?: string;
  /** What's in its dropdown. Those have no dropdown of their own. */
  children?: MenuItem[];
}

function menuItems(raw: unknown, depth = 0): MenuItem[] {
  if (!Array.isArray(raw) || depth > 1) return [];
  return raw.flatMap((i: Partial<MenuItem>) => {
    if (typeof i?.label !== "string") return [];
    const children = menuItems(i.children, depth + 1);
    const item: MenuItem = { label: i.label };
    if (typeof i.url === "string") item.url = i.url;
    if (children.length) item.children = children;
    return item.url || item.children ? [item] : [];
  });
}

/** The main menu the owner made under Content, Menus. Without one, the site's first eight pages. */
export function mainMenu(ctx: RenderContext): MenuItem[] {
  const nav = ctx.bySlug("menus", "main");
  if (nav && Array.isArray(nav.data.items)) return menuItems(nav.data.items);
  return ctx
    .query("pages", { limit: 8 })
    .flatMap((p) => (p.url ? [{ label: String(p.data.title), url: p.url }] : []));
}

/**
 * Minutes to read a rich text value, at 230 words a minute. In a list, ask the query for `"words"`
 * and give that instead, so the text needn't be read.
 */
export function readingTime(value: unknown): number {
  const words =
    typeof value === "number" ? value : plainText(value).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 230));
}

/** About how wide an image of each size is, so browsers fetch a copy that fits. */
const imageSizes: Record<string, string> = { small: "16rem", medium: "24rem", large: "34rem" };

function renderNode(node: PMNode, key: number, state: RenderState): ComponentChildren {
  state.depth++;
  const kids = (node.content ?? []).map((child, i) => renderNode(child, i, state));
  state.depth--;
  const a = node.attrs ?? {};
  switch (node.type) {
    case "text":
      return renderText(node, state);
    case "paragraph":
      return <p key={key}>{kids}</p>;
    case "heading": {
      const level = Math.min(Math.max(Number(a.level) || 2, 2), 6);
      const H = `h${level}` as "h2";
      // Only top-level headings are numbered by `headings`; nested ones get no id.
      const id = state.depth === 0 ? state.headingIds.shift() : undefined;
      return (
        <H key={key} id={id}>
          {kids}
        </H>
      );
    }
    case "bulletList":
      return <ul key={key}>{kids}</ul>;
    case "orderedList":
      return (
        <ol key={key} start={Number(a.start) > 1 ? Number(a.start) : undefined}>
          {kids}
        </ol>
      );
    case "listItem":
      return <li key={key}>{kids}</li>;
    case "blockquote":
      return <blockquote key={key}>{kids}</blockquote>;
    case "codeBlock":
      return (
        <pre key={key}>
          <code>{kids}</code>
        </pre>
      );
    case "horizontalRule":
      return <hr key={key} />;
    case "hardBreak":
      return <br key={key} />;
    case "image": {
      const align = ["left", "right"].find((v) => v === a.align);
      // One at the side needs room for text beside it.
      const size = Object.keys(imageSizes).find((v) => v === a.size) ?? (align ? "medium" : null);
      const place = [align, !align && size ? "center" : null, size].flatMap((v) =>
        v ? [`image-${v}`] : [],
      );
      return (
        <figure key={key} class={place.length ? place.join(" ") : undefined}>
          <img
            src={safeHref(a.src)}
            alt={String(a.alt ?? "")}
            loading="lazy"
            decoding="async"
            {...(typeof a.srcset === "string" && a.srcset.startsWith("/media/")
              ? {
                  srcset: a.srcset,
                  sizes: `(max-width: 48rem) 100vw, ${size ? imageSizes[size] : "48rem"}`,
                }
              : {})}
            {...(Number(a.width) > 0 && Number(a.height) > 0
              ? { width: Number(a.width), height: Number(a.height) }
              : {})}
          />
          {a.caption ? <figcaption>{String(a.caption)}</figcaption> : null}
        </figure>
      );
    }
    case "embed": {
      const player = videoPlayer(String(a.url ?? ""));
      if (player)
        return (
          <Video key={key} url={String(a.url)} title={a.title ? String(a.title) : undefined} />
        );
      const href = safeHref(a.url);
      return href ? (
        <div key={key} class="embed">
          <a href={href}>{String(a.title ?? a.url)}</a>
        </div>
      ) : null;
    }
    case "table":
      return (
        <div key={key} class="table">
          <table>
            <tbody>{kids}</tbody>
          </table>
        </div>
      );
    case "tableRow":
      return <tr key={key}>{kids}</tr>;
    case "tableHeader":
      return <th key={key}>{kids}</th>;
    case "tableCell":
      return <td key={key}>{kids}</td>;
    case "footnoteRef": {
      const label = safeLabel(a.label);
      const first = !state.referenced.has(label);
      state.referenced.add(label);
      return (
        <sup key={key} class="footnote-ref" id={first ? `fnref-${label}` : undefined}>
          <a href={`#fn-${label}`}>{state.numbers.get(label) ?? label}</a>
        </sup>
      );
    }
    case "footnotes":
      return (
        <section key={key} class="footnotes">
          <ol>{kids}</ol>
        </section>
      );
    case "footnote": {
      const label = safeLabel(a.label);
      return (
        <li key={key} id={`fn-${label}`}>
          {kids}
          <a href={`#fnref-${label}`} class="footnote-backref" aria-label="Back to text">
            ↩
          </a>
        </li>
      );
    }
    case "callout": {
      // The word says what the color does, for people who can't see it.
      const tone = a.tone === "tip" ? "Tip" : a.tone === "warning" ? "Warning" : null;
      return (
        <div key={key} class={`callout${tone ? ` callout-${a.tone}` : ""}`} role="note">
          {tone ? <p class="callout-label">{tone}</p> : null}
          {kids}
        </div>
      );
    }
    case "banner":
      return (
        <div key={key} class="banner">
          {kids}
        </div>
      );
    case "features":
      return (
        <div key={key} class="features">
          {kids}
        </div>
      );
    case "themeBlock": {
      const name = /^[a-z][a-z0-9-]*$/.test(String(a.name)) ? String(a.name) : "";
      const View = Object.hasOwn(themeBlocks, name) ? themeBlocks[name] : undefined;
      return View ? (
        <View key={key}>{kids}</View>
      ) : (
        <div key={key} class={name ? `block block-${name}` : undefined}>
          {kids}
        </div>
      );
    }
    case "feature":
      return (
        <div key={key} class="feature">
          {kids}
        </div>
      );
    case "button": {
      const href = safeHref(a.href);
      // Nothing to press until it has both.
      return href && textOf(node).trim() ? (
        <p key={key} class="button-row">
          <a class="button" href={href}>
            {kids}
          </a>
        </p>
      ) : null;
    }
    case "plugin": {
      // Core puts in what the plugin shows, or nothing when it's off.
      const name = [a.plugin, a.piece].filter(Boolean).join("/");
      return /^[a-z][a-z0-9-]*(\/[a-z][a-z0-9.-]*)?$/.test(name)
        ? h("cf-piece", { key, name })
        : null;
    }
    case "legacyHtml":
      // Core cleans the HTML before a theme gets it; what was saved never reaches this far.
      return a.html ? (
        <div key={key} class="html-block" dangerouslySetInnerHTML={{ __html: String(a.html) }} />
      ) : null;
    default:
      return kids.length ? <div key={key}>{kids}</div> : null;
  }
}

export function RichText({ value }: { value: unknown }): VNode | null {
  const doc = value as PMNode | null | undefined;
  if (doc?.type !== "doc") return null;
  const numbers = new Map<string, number>();
  for (const block of doc.content ?? []) {
    if (block.type !== "footnotes") continue;
    for (const fn of block.content ?? []) numbers.set(safeLabel(fn.attrs?.label), numbers.size + 1);
  }
  const state: RenderState = {
    numbers,
    referenced: new Set(),
    noted: new Set(),
    headingIds: headings(doc).map((h) => h.id),
    depth: 0,
  };
  return <div class="rich-text">{(doc.content ?? []).map((n, i) => renderNode(n, i, state))}</div>;
}

/** Plain text of a rich text value, for excerpts. */
export function plainText(value: unknown, max = Number.POSITIVE_INFINITY): string {
  const parts: string[] = [];
  const walk = (n: PMNode) => {
    if (n.text) parts.push(n.text);
    if (n.type === "legacyHtml") parts.push(`${String(n.attrs?.text ?? "")} `);
    for (const c of n.content ?? []) walk(c);
    if (n.type === "paragraph" || n.type === "heading" || n.type === "button") parts.push(" ");
  };
  if (value && typeof value === "object") walk(value as PMNode);
  const text = parts.join("").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")}…` : text;
}

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * A day, such as "March 4, 2026", in the site's time zone and the style its owner chose. The sandbox
 * has no Intl, so core passes in when the zone's offset changed and the date is built by hand.
 */
export function formatDate(iso: unknown): string {
  if (typeof iso !== "string") return "";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const site = (globalThis as { __cf_dates?: { style?: string; changes?: [number, number][] } })
    .__cf_dates;
  const changes = site?.changes ?? [];
  const offset = (changes.findLast(([from]) => from <= at) ?? changes[0])?.[1] ?? 0;
  const d = new Date(at + offset * 60_000);
  const [day, month, year] = [d.getUTCDate(), months[d.getUTCMonth()] ?? "", d.getUTCFullYear()];
  switch (site?.style) {
    case "31 December 2026":
      return `${day} ${month} ${year}`;
    case "Dec 31, 2026":
      return `${month.slice(0, 3)} ${day}, ${year}`;
    case "31 Dec 2026":
      return `${day} ${month.slice(0, 3)} ${year}`;
    case "2026-12-31":
      return d.toISOString().slice(0, 10);
    default:
      return `${month} ${day}, ${year}`;
  }
}

/** Only the site's own people get one, so nobody can pass for them by typing a name. */
const badges = { author: "Author", editor: "Editor", team: "Site team" };

/** How many conversations show before "Show more comments". */
const commentStep = 25;

/**
 * The comments under a page and the form to write one, or nothing where the owner has them off. Put
 * it at the end of a layout, and style `.comments` and what's in it. The form works without scripts:
 * whoever isn't signed in writes first, then confirms their email address.
 */
export function Comments({
  ctx,
  doc,
  title = "Comments",
}: {
  ctx: RenderContext;
  doc: DocData | null;
  title?: string;
}): VNode | null {
  const all = doc ? ctx.comments(doc.id) : null;
  if (!doc || !all || (!all.open && !all.count)) return null;
  const site = String(ctx.site.title ?? "") || "This site";
  const one = (c: CommentData, replies: CommentData[] = []): VNode => {
    const name = c.name || (c.staff ? site : "Reader");
    return (
      <li key={c.id} id={`comment-${c.id}`} class={c.staff ? "comment comment-staff" : "comment"}>
        {c.removed ? (
          <p class="comment-gone">This comment was removed.</p>
        ) : (
          <>
            <p class="comment-head">
              <strong class="comment-name">{name}</strong>
              {c.staff ? <span class="comment-badge">{badges[c.role ?? "team"]}</span> : null}
              <a class="comment-date" href={`#comment-${c.id}`}>
                <time datetime={c.at}>{formatDate(c.at)}</time>
              </a>
              {c.edited ? <span class="comment-edited">Edited</span> : null}
            </p>
            <div class="comment-text">
              {c.text.split("\n\n").map((p, i) => (
                <p key={i}>
                  {p.split("\n").flatMap((line, j) => (j ? [<br key={j} />, line] : [line]))}
                </p>
              ))}
            </div>
            {all.open ? (
              <a
                class="comment-reply"
                rel="nofollow"
                href={`/account/comment?on=${doc.id}&to=${c.id}`}
                aria-label={`Reply to ${name}`}
              >
                Reply
              </a>
            ) : null}
          </>
        )}
        {replies.length ? <ol class="comment-replies">{replies.map((r) => one(r))}</ol> : null}
      </li>
    );
  };
  // Each step opens the next, so a long conversation starts short and needs no scripts.
  const from = (start: number): ComponentChildren => {
    const rest = all.threads.length - start - commentStep;
    return (
      <>
        <ol class="comment-list">
          {all.threads.slice(start, start + commentStep).map((t) => one(t, t.replies))}
        </ol>
        {rest > 0 ? (
          <details class="comments-more">
            <summary>Show more comments</summary>
            {from(start + commentStep)}
          </details>
        ) : null}
      </>
    );
  };
  return (
    <section class="comments" id="comments" aria-labelledby="comments-title">
      <h2 class="comments-title" id="comments-title">
        {title}
        {all.count ? <span class="comments-count"> {all.count}</span> : null}
      </h2>
      {all.count ? from(0) : null}
      {all.open ? (
        <form class="comment-form" method="post" action="/account/comment">
          <input type="hidden" name="on" value={doc.id} />
          <label for="comment-text">
            {all.count ? "Add a comment" : "Write the first comment"}
          </label>
          <textarea id="comment-text" name="text" rows={4} maxLength={5000} required />
          <label for="comment-name">
            Name to show <span class="comment-optional">(you can leave it empty)</span>
          </label>
          <input id="comment-name" name="name" maxLength={60} autocomplete="nickname" />
          <button type="submit">Post comment</button>
          <p class="comment-hint">
            {ctx.member === "member"
              ? "Your email address is never shown."
              : "We'll ask for your email address to send you a code. It's never shown."}
          </p>
        </form>
      ) : (
        <p class="comments-closed">Comments are closed.</p>
      )}
    </section>
  );
}

/** The most items a query gives, and so the most in one list. */
const longest = 500;

/**
 * A list that starts with `step` items, and a "Show more" button that adds as many each time. The
 * button is a link to the same page with a longer list, so it works without scripts and in any
 * `ctx.view`. With them, the new items are put under the others. Give `items` as a function when you
 * can, so no more are read than are shown:
 *
 *     <ShowMore ctx={ctx} name="latest" step={9} class="cards" items={(limit) =>
 *       ctx.query("posts", { orderBy: ["publishedAt", "desc"], limit })}>
 *       {(post, id) => <Card post={post} id={id} />}
 *     </ShowMore>
 *
 * Draw one element for each item, with `id` on it: a visitor without scripts lands on the first new one.
 */
export function ShowMore<T>({
  ctx,
  name,
  step = 10,
  items,
  children,
  as: List = "div",
  class: className,
  label = "Show more",
}: {
  ctx: RenderContext;
  /** Lowercase letters, digits and dashes, different for each list on a page. It's the list's id too. */
  name: string;
  step?: number;
  items: T[] | ((limit: number) => T[]);
  children: (item: T, id: string) => ComponentChildren;
  /** What the list is. Default `div`. */
  as?: "div" | "ul" | "ol";
  class?: string;
  label?: string;
}): VNode {
  if (!/^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(name))
    throw new Error(
      `<ShowMore name="${name}">: use lowercase letters, digits and dashes, such as "latest"`,
    );
  const steps = ctx.more[name] ?? 1;
  const shown = step * steps;
  const all =
    typeof items === "function"
      ? items(ctx.static ? longest : Math.min(shown + 1, longest))
      : items;
  const draw = (from: number, to: number) =>
    all.slice(from, to).map((item, i) => children(item, `${name}-${from + i + 1}`));
  // Plain files can't answer a longer address, so everything is in the page, one step inside the other.
  const rest = (from: number): ComponentChildren =>
    from < all.length ? (
      <details class="more">
        <summary class="button">{label}</summary>
        <List class={className}>{draw(from, from + step)}</List>
        {rest(from + step)}
      </details>
    ) : null;
  const asked = Object.entries({ ...ctx.more, [name]: steps + 1 }).map((list) => list.join("-"));
  const view = ctx.view ? `view=${ctx.view}&` : "";
  return (
    <>
      <List id={name} class={className}>
        {draw(0, ctx.static ? step : shown)}
      </List>
      {ctx.static ? rest(step) : null}
      {!ctx.static && all.length > shown ? (
        <p class="more">
          <a
            class="button"
            data-more={name}
            href={`${ctx.path}?${view}more=${asked.join(".")}#${name}-${shown + 1}`}
          >
            {label}
          </a>
        </p>
      ) : null}
    </>
  );
}

/** A search snippet with its matching words in <mark>. Everything else stays plain, escaped text. */
export function Highlight({ text }: { text: string }): VNode {
  const parts = text.split(/(\uE000[^\uE001]*\uE001)/);
  return h(
    "span",
    null,
    parts.map((part) =>
      part.startsWith("\uE000")
        ? h("mark", null, part.slice(1, -1))
        : part.replace(/[\uE000\uE001]/g, ""),
    ),
  );
}

/**
 * A small part of a page that reacts to the visitor, such as a calculator: the component that
 * `interactive/<part>.tsx` exports by default. It's the only theme code that runs in the browser. It
 * gets a frame of its own, with the theme's styles but cut off from the rest of the page, the
 * visitor's cookies and other websites. Everything it needs to know goes in `props`, which has to
 * survive JSON. What's inside shows to visitors without JavaScript.
 */
export function Interactive({
  part,
  title,
  props = {},
  height = 240,
  children,
}: {
  part: string;
  /** What it is, for people using a screen reader, such as "Savings calculator". */
  title: string;
  props?: Record<string, unknown>;
  /** About how tall it is, so the page doesn't jump before it has measured itself. */
  height?: number;
  children?: ComponentChildren;
}): VNode<{ class: string }> {
  return h<{ class: string }>(
    "div",
    { class: "cf-interactive-part" },
    h("iframe", {
      class: "cf-interactive",
      // Core swaps in the address of this version.
      src: `/_interactive/${part}`,
      name: JSON.stringify(props),
      title,
      width: "100%",
      height,
      frameBorder: "0",
      loading: "lazy",
      sandbox: "allow-scripts allow-top-navigation-by-user-activation",
    }),
    children ? h("noscript", null, children) : null,
  );
}

/**
 * A part of a page that changes by itself, such as "Open now": the component that `fresh/<part>.tsx`
 * exports by default, which gets `props` and `ctx`. The page around it stays cached, and this is
 * drawn again once it's `seconds` old. Everyone sees the same one. It's drawn on the server, so the
 * page needs no script. What's inside shows if it can't be drawn, and in an exported site.
 */
export function Fresh({
  part,
  props = {},
  seconds = 60,
  children,
}: {
  part: string;
  props?: Record<string, unknown>;
  /** How old it may get: from 1 to a day's worth. */
  seconds?: number;
  children?: ComponentChildren;
}): VNode<{ part: string }> {
  return h<{ part: string }>(
    "cf-fresh",
    {
      part,
      seconds: Math.round(seconds) || 60,
      data: encodeURIComponent(JSON.stringify(props)).replace(/'/g, "%27"),
    } as { part: string },
    children,
  );
}

/**
 * A place where plugins can show, e.g. `<Slot name="footer" />`. The owner chooses what goes in it.
 * Core replaces it after rendering with safe HTML from approved plugins, and leaves nothing behind
 * when it's empty. Use the names themes share where they fit: `top`, `article.start`, `article.end`
 * and `footer`. Write the name out, so the admin can list it. What you put inside shows too, before
 * the plugins, unless one is made to take its place. That can't hold another slot.
 */
export function Slot({
  name,
  children,
}: {
  name: string;
  children?: ComponentChildren;
}): VNode<{ name: string }> {
  return h("cf-slot", { name }, children);
}
