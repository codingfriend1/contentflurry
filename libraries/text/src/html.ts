import { type ChildNode, type Element, isTag, isText } from "domhandler";
import { parseDocument } from "htmlparser2";

// Old HTML kept from another site (`legacyHtml` blocks). Whoever wrote the document wrote the HTML,
// so it's never trusted: it's cleaned each time a page is drawn. Nothing of the input
// is copied through. It's parsed, and a new piece of HTML is written with only the elements and
// attributes listed here, so anything not listed, or invented later, is left out.
//
// Not the sanitize-html package: it cleans one element at a time without knowing what it's inside, so a
// stray list item or table cell gets through and can break the page around it. It also brings a CSS
// parser and a date library.

interface HtmlRewrite {
  /** A link's new address, e.g. an old-site address moved to its new path. */
  link?(href: string): string;
  /** An image's new address, or null to leave the image out. */
  image?(src: string): string | null;
}

/** Elements that are kept, with the attributes each may have. */
const allowed: Record<string, readonly string[]> = {
  ...Object.fromEntries(
    (
      "p div span br hr h2 h3 h4 h5 h6 ul dl dt dd pre code kbd samp var strong b em i u s strike " +
      "sub sup small mark cite figure figcaption table caption thead tbody tfoot tr summary " +
      "blockquote q del ins"
    )
      .split(" ")
      .map((tag) => [tag, []]),
  ),
  a: ["href"],
  abbr: ["title"],
  audio: ["src", "loop"],
  details: ["open"],
  img: ["src", "alt", "width", "height"],
  li: ["value"],
  ol: ["start", "reversed"],
  source: ["src", "type"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan", "scope"],
  time: ["datetime"],
  track: ["src", "kind", "srclang", "label"],
  video: ["src", "poster", "loop", "width", "height"],
};

/** Elements that stand for another one here. A page has one `main` and one `h1`, and both are the theme's. */
const renamed: Record<string, string> = {
  address: "div",
  article: "div",
  aside: "div",
  center: "div",
  footer: "div",
  h1: "h2",
  header: "div",
  main: "div",
  nav: "div",
  section: "div",
};

/** Left out together with everything in them. Any other unknown element loses its tag but keeps its text. */
const dropped = new Set(
  (
    "script style noscript template form input button select textarea object embed applet svg math " +
    "canvas link meta base head title frame frameset noframes noembed xmp plaintext portal dialog"
  ).split(" "),
);

/** Elements that only mean something inside another, and would break the page's own list or table. */
const inside: Record<string, readonly string[]> = {
  li: ["ul", "ol"],
  dt: ["dl"],
  dd: ["dl"],
  summary: ["details"],
  source: ["audio", "video"],
  track: ["audio", "video"],
  ...Object.fromEntries(
    ["caption", "thead", "tbody", "tfoot", "tr", "td", "th"].map((tag) => [tag, ["table"]]),
  ),
};

const empty = new Set(["br", "hr", "img", "source", "track"]);
const flags = new Set(["open", "reversed", "loop"]);
const numbers = new Set(["width", "height", "colspan", "rowspan", "start", "value"]);

/** Deeper nesting than any real page has; past it, content is left out rather than risk the server. */
const maxDepth = 100;

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => escapes[c] as string);

/** The address if it uses one of these schemes or none, else null. Browsers ignore tabs and newlines in one. */
function address(raw: string, schemes: readonly string[]): string | null {
  const url = raw.replace(/[\t\n\r]/g, "").trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that's what is being refused
  if (!url || /[\u0000-\u001f\u007f]/.test(url)) return null;
  const scheme = /^([^/?#:]*):/.exec(url)?.[1];
  return scheme === undefined || schemes.includes(scheme.toLowerCase()) ? url : null;
}

const linkSchemes = ["http", "https", "mailto", "tel"];
const fileSchemes = ["https"];

function attribute(tag: string, name: string, raw: string, rewrite: HtmlRewrite): string | null {
  if (flags.has(name)) return "";
  if (numbers.has(name)) return /^\d{1,4}$/.test(raw.trim()) ? raw.trim() : null;
  if (name === "href") return address(rewrite.link?.(raw) ?? raw, linkSchemes);
  if (name === "poster" || (tag === "img" && name === "src")) {
    const src = rewrite.image ? rewrite.image(raw) : raw;
    return src === null ? null : address(src, fileSchemes);
  }
  if (name === "src") return address(rewrite.link?.(raw) ?? raw, fileSchemes);
  return raw;
}

/** HTML that's safe to put in a page, made from HTML nobody has checked. */
export function cleanHtml(input: string | ChildNode[], rewrite: HtmlRewrite = {}): string {
  const write = (nodes: ChildNode[], open: readonly string[]): string =>
    nodes.map((n) => (isText(n) ? escapeHtml(n.data) : isTag(n) ? element(n, open) : "")).join("");

  const element = (el: Element, open: readonly string[]): string => {
    if (dropped.has(el.name) || el.attribs.hidden !== undefined || open.length >= maxDepth)
      return "";
    if (el.name === "iframe") {
      // Another site's page inside this one could track visitors, so it's a link they can choose.
      const src = address(el.attribs.src ?? "", fileSchemes);
      return src && !open.includes("a")
        ? `<a href="${escapeHtml(src)}">${escapeHtml(el.attribs.title?.trim() || src)}</a>`
        : "";
    }
    const tag = renamed[el.name] ?? el.name;
    const parents = inside[tag];
    const keep =
      Object.hasOwn(allowed, tag) &&
      (!parents || parents.some((p) => open.includes(p))) &&
      !(tag === "a" && open.includes("a"));
    if (!keep) return write(el.children, [...open, ""]);
    const attrs: Record<string, string> = {};
    for (const name of allowed[tag] as readonly string[]) {
      const raw = el.attribs[name];
      const value = raw === undefined ? null : attribute(tag, name, raw, rewrite);
      if (value !== null) attrs[name] = value;
    }
    if (tag === "img") {
      if (!attrs.src) return "";
      Object.assign(attrs, { alt: attrs.alt ?? "", loading: "lazy", decoding: "async" });
    }
    if ((tag === "source" || tag === "track") && !attrs.src) return "";
    // Nothing plays or downloads until the visitor presses play.
    if (tag === "audio" || tag === "video") Object.assign(attrs, { controls: "", preload: "none" });
    const written = Object.entries(attrs)
      .map(([name, value]) =>
        value || name === "alt" ? ` ${name}="${escapeHtml(value)}"` : ` ${name}`,
      )
      .join("");
    if (empty.has(tag)) return `<${tag}${written}>`;
    return `<${tag}${written}>${write(el.children, [...open, tag])}</${tag}>`;
  };

  return write(typeof input === "string" ? parseDocument(input).children : input, []).trim();
}

/** The words in some HTML, with its character codes turned into characters. */
export function htmlToText(html: string): string {
  const walk = (nodes: ChildNode[], depth: number): string =>
    depth > maxDepth
      ? ""
      : nodes
          .map((n) =>
            isText(n)
              ? n.data
              : isTag(n) && !dropped.has(n.name)
                ? walk(n.children, depth + 1)
                : "",
          )
          .join("");
  return walk(parseDocument(html).children, 0).replace(/\s+/g, " ").trim();
}

/** The HTML of every HTML block in some field values, wherever it's nested. */
export function htmlBlocksIn(value: unknown): string[] {
  const found: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) for (const item of v) walk(item);
    else if (v && typeof v === "object") {
      const node = v as { type?: unknown; attrs?: unknown };
      if (node.type === "legacyHtml") found.push(blockHtml(node));
      for (const item of Object.values(v)) walk(item);
    }
  };
  walk(value);
  return found;
}

/** An HTML block's HTML as it was saved, so not safe to draw. */
export function blockHtml(node: { attrs?: unknown }): string {
  const html = (node.attrs as { html?: unknown } | null | undefined)?.html;
  return typeof html === "string" ? html.replace(/\r\n?/g, "\n").trim() : "";
}
