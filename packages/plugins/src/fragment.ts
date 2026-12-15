// Plugins return a small node tree, never HTML. Core turns it into HTML here, keeping only the
// elements and attributes listed below and escaping everything else, so a plugin can't add scripts,
// styles, iframes or event handlers to a page.

export type FragmentNode =
  | string
  | { tag: string; attrs?: Record<string, string | number | boolean>; children?: FragmentNode[] };

const common = ["class", "id", "aria-label", "aria-hidden", "role"];
const allowed: Record<string, readonly string[]> = {
  div: common,
  section: common,
  aside: common,
  p: common,
  span: common,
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
  ],
  textarea: [...common, "name", "placeholder", "required", "autocomplete", "maxlength", "rows"],
  button: [...common, "type"],
};
const voidTags = new Set(["br", "input"]);
const inputTypes = new Set(["text", "email", "hidden", "checkbox", "url"]);

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * HTML for a plugin's fragment. Links may go to site paths or http(s) addresses; forms may only post
 * to the plugin's own routes (`/_p/<plugin>/…`). Anything else is dropped.
 */
export function fragmentToHtml(node: unknown, plugin: string, depth = 0): string {
  if (depth > 30) return "";
  if (typeof node === "string" || typeof node === "number") return escapeHtml(String(node));
  if (Array.isArray(node)) return node.map((n) => fragmentToHtml(n, plugin, depth)).join("");
  if (typeof node !== "object" || node === null) return "";
  const { tag, attrs, children } = node as { tag?: unknown; attrs?: unknown; children?: unknown };
  if (typeof tag !== "string" || !Object.hasOwn(allowed, tag)) {
    // Unknown elements are dropped, but their text is kept.
    return Array.isArray(children) ? fragmentToHtml(children, plugin, depth + 1) : "";
  }
  const names = allowed[tag] ?? [];
  let out = `<${tag}`;
  for (const [key, raw] of Object.entries(
    typeof attrs === "object" && attrs !== null ? attrs : {},
  )) {
    if (!names.includes(key) || raw === false || raw === null || raw === undefined) continue;
    const value = String(raw);
    if (key === "href" && !/^(\/(?!\/)|https?:\/\/|#|mailto:)/i.test(value)) continue;
    if (key === "action" && !value.startsWith(`/_p/${plugin}/`)) continue;
    if (key === "method" && !/^(get|post)$/i.test(value)) continue;
    if (key === "type" && tag === "input" && !inputTypes.has(value)) continue;
    out += raw === true ? ` ${key}` : ` ${key}="${escapeHtml(value)}"`;
  }
  // A link out of the site never passes on the page's address or gets access to it.
  if (
    tag === "a" &&
    /^https?:/i.test(String((attrs as Record<string, unknown> | undefined)?.href ?? ""))
  ) {
    if (!/\brel=/.test(out)) out += ' rel="noopener noreferrer"';
  }
  out += ">";
  if (voidTags.has(tag)) return out;
  if (Array.isArray(children)) out += fragmentToHtml(children, plugin, depth + 1);
  return `${out}</${tag}>`;
}
