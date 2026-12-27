// What a plugin shows comes out of the sandbox as a small node tree, never HTML. Core turns it into
// HTML here, keeping only the elements and attributes listed below and escaping everything else, so a
// plugin can't add scripts, styles, iframes or event handlers to a page. What its interactive parts run
// stays in a locked frame.

import { escapeHtml, partFrame, SandboxError } from "@contentflurry/render";
import { chartToHtml } from "./charts.ts";

export type FragmentNode =
  | string
  | { tag: string; attrs?: Record<string, string | number | boolean>; children?: FragmentNode[] };

const common = ["class", "id", "aria-label", "aria-labelledby", "aria-hidden", "role"];
const allowed: Record<string, readonly string[]> = {
  div: common,
  section: common,
  aside: common,
  p: common,
  span: [...common, "aria-current"],
  strong: common,
  em: common,
  small: common,
  h2: common,
  h3: common,
  ul: common,
  ol: common,
  li: common,
  br: [],
  a: [...common, "href", "rel"],
  img: ["class"],
  form: [...common, "action", "method"],
  label: [...common, "for"],
  input: [
    ...common,
    "type",
    "name",
    "placeholder",
    "required",
    "autocomplete",
    "value",
    "tabindex",
    "maxlength",
    "checked",
  ],
  textarea: [...common, "name", "placeholder", "required", "autocomplete", "maxlength", "rows"],
  button: [...common, "type", "name", "value", "aria-pressed", "title"],
  table: common,
  caption: common,
  thead: common,
  tbody: common,
  tr: common,
  th: [...common, "scope", "aria-sort"],
  td: common,
};
/** What JSX also calls them. Others differ only in their capitals, such as `maxLength`. */
const attributeNames: Record<string, string> = { className: "class", htmlFor: "for" };
const voidTags = new Set(["br", "input", "img"]);
const inputTypes = new Set(["text", "email", "hidden", "checkbox", "radio", "url"]);

/** One of the site's own pictures, by the id it has in an image field. Null when there's none. */
type FindPicture = (id: string) => {
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
  srcset: string | null;
} | null;

interface FragmentOptions {
  plugin: string;
  picture?: FindPicture;
  /** Added to where forms go, so a widget that answers is found again. */
  from?: string | undefined;
  /** The file of each of the plugin's interactive parts. */
  parts?: ReadonlyMap<string, string>;
  /**
   * The address of the plugin's admin page it's drawn on. There, charts are drawn, and a link that
   * starts with `?` goes to the same page with other choices, such as another range of dates.
   */
  adminPage?: string;
}

/**
 * HTML for a plugin's fragment. Links may go to site paths or http(s) addresses; forms may only post
 * to the plugin's own actions (`/_p/<plugin>/…`). Pictures are the site's own, named by id, so a page
 * never loads one from somewhere else. Anything else is dropped.
 */
export function fragmentToHtml(node: unknown, options: FragmentOptions, depth = 0): string {
  const { plugin, from = "" } = options;
  if (depth > 30) return "";
  if (typeof node === "string" || typeof node === "number") return escapeHtml(String(node));
  if (Array.isArray(node)) return node.map((n) => fragmentToHtml(n, options, depth)).join("");
  if (typeof node !== "object" || node === null) return "";
  const { tag, attrs, children } = node as { tag?: unknown; attrs?: unknown; children?: unknown };
  if (tag === "interactive") return partOf(attrs, children, options, depth);
  if (tag === "chart") return options.adminPage ? chartToHtml(attrs) : "";
  if (typeof tag !== "string" || !Object.hasOwn(allowed, tag)) {
    // Unknown elements are dropped, but their text is kept.
    return Array.isArray(children) ? fragmentToHtml(children, options, depth + 1) : "";
  }
  const names = allowed[tag] ?? [];
  let out = `<${tag}`;
  // Tables scroll sideways on a phone in the admin, so a keyboard has to be able to reach them.
  if (tag === "table" && options.adminPage) out += ' tabindex="0"';
  if (tag === "img") {
    const { media, alt } = (attrs ?? {}) as { media?: unknown; alt?: unknown };
    const found = typeof media === "string" ? options.picture?.(media) : null;
    if (!found) return "";
    const shown = {
      src: found.url,
      alt: typeof alt === "string" ? alt : found.alt,
      width: found.width,
      height: found.height,
      srcset: found.srcset || null,
      sizes: found.srcset ? "(max-width: 40rem) 100vw, 24rem" : null,
      loading: "lazy",
    };
    for (const [key, value] of Object.entries(shown))
      if (value !== null) out += ` ${key}="${escapeHtml(String(value))}"`;
  }
  let rel: string[] = [];
  for (const [written, raw] of Object.entries(
    typeof attrs === "object" && attrs !== null ? attrs : {},
  )) {
    const key = attributeNames[written] ?? written.toLowerCase();
    if (!names.includes(key) || raw === null || raw === undefined) continue;
    // `false` is something to say here, and leaves any other attribute out.
    const spoken = key.startsWith("aria-");
    if (raw === false && !spoken) continue;
    let value = String(raw);
    if (key === "rel") {
      rel = value.toLowerCase().split(/\s+/).filter(Boolean);
      continue;
    }
    if (key === "href" && options.adminPage && value.startsWith("?"))
      value = options.adminPage + value;
    if (key === "href" && !/^(\/(?!\/)|https?:\/\/|#|mailto:)/i.test(value)) continue;
    // The whole address, since a browser follows `..` in it to anywhere on the site.
    if (
      key === "action" &&
      /^\/_p\/([^/]+)\/[a-z][a-zA-Z0-9-]*(?:[?#].*)?$/.exec(value)?.[1] !== plugin
    )
      continue;
    if (key === "action" && from) {
      out += ` action="${escapeHtml(value.replace(/[?#].*$/, "") + from)}"`;
      continue;
    }
    if (key === "method" && !/^(get|post)$/i.test(value)) continue;
    if (key === "type" && tag === "input" && !inputTypes.has(value)) continue;
    out += raw === true && !spoken ? ` ${key}` : ` ${key}="${escapeHtml(value)}"`;
  }
  // A link out of the site never passes on the page's address or gets access to it.
  const outside = tag === "a" && / href="https?:/i.test(out) ? ["noopener", "noreferrer"] : [];
  const says = [...new Set([...rel.filter((word) => word !== "opener"), ...outside])].join(" ");
  if (says) out += ` rel="${escapeHtml(says)}"`;
  out += ">";
  if (voidTags.has(tag)) return out;
  if (Array.isArray(children)) out += fragmentToHtml(children, options, depth + 1);
  return `${out}</${tag}>`;
}

/** A part that runs in the visitor's browser, in a frame that can't reach the page or anyone else. */
function partOf(
  attrs: unknown,
  children: unknown,
  options: FragmentOptions,
  depth: number,
): string {
  // The admin runs nothing of a plugin's, not even in a frame. What's there without scripts shows.
  if (options.adminPage)
    return Array.isArray(children) ? fragmentToHtml(children, options, depth + 1) : "";
  const { part, title, props, height } = (attrs ?? {}) as Record<string, unknown>;
  const file = options.parts?.get(String(part));
  if (!file)
    throw new SandboxError(
      "error",
      `The plugin shows an interactive part called "${String(part)}", but it has no interactive/${String(part)}.tsx`,
    );
  const frame = partFrame(file, {
    title: String(title ?? ""),
    props: JSON.stringify(props ?? {}),
    height: Math.min(Math.max(Math.round(Number(height)) || 240, 1), 5000),
  });
  const instead = Array.isArray(children) ? fragmentToHtml(children, options, depth + 1) : "";
  return `<div class="cf-interactive-part cf-part">${frame}${instead && `<noscript>${instead}</noscript>`}</div>`;
}
