import type { TypeDef } from "@contentflurry/schema";
import type { Reading } from "../data/broker/reading.ts";
import type { Doc } from "../data/broker/types.ts";
import type { Principal } from "../data/permissions.ts";
import { textOf } from "./search.ts";

// What's worth a look before publishing. It's advice, unless the owner made a rule of it (see
// publish-rules.ts). Nothing
// outside the site is asked, so a link to another site is never opened to see if it works.

/** One thing to look at. `what` says which kind, so the words for it live with whoever shows it. */
export type ContentCheck =
  /** A picture in the text with no description. `src` says which. */
  | { what: "picture"; field: string; src: string }
  /** The same for a picture chosen in a field, such as the cover, which keeps its own in the library. */
  | { what: "chosen-picture"; field: string; media: string }
  | { what: "link"; field: string; href: string; text: string; leads: "draft" | "nowhere" }
  | { what: "heading"; field: string; text: string; level: number; after: number }
  /** A button without an address, which visitors don't see. */
  | { what: "button"; field: string; text: string }
  /** A plugin's piece in the text, when that plugin isn't on. */
  | { what: "plugin"; field: string; plugin: string }
  | { what: "long-title"; length: number }
  | { what: "no-summary" }
  | { what: "no-cover"; field: string };

/** Worth fixing, because it gets in a reader's way. The others only make a page do better. */
export const gettingInTheWay = (check: ContentCheck) =>
  ["picture", "chosen-picture", "link", "button", "plugin", "heading"].includes(check.what);

/** Search engines cut titles at roughly this many letters. */
const longTitle = 70;

interface Node {
  type?: unknown;
  text?: unknown;
  content?: unknown;
  attrs?: Record<string, unknown> | null;
  marks?: { type?: unknown; attrs?: Record<string, unknown> | null }[];
}

export type LinkStates = Map<string, "opens" | "draft" | "nowhere">;

const blank = (value: unknown) => !textOf(value).trim();

/** Look through one document, as `p` sees it. `siteUrl` tells the site's own full addresses from others. */
export function checkContent(
  broker: Reading,
  p: Principal,
  doc: Pick<Doc, "type" | "data">,
  siteUrl?: string,
  /** Where paths lead, kept between calls when many documents are looked through at once. */
  states: LinkStates = new Map(),
): ContentCheck[] {
  const def = broker.types[doc.type];
  if (!def) return [];
  const found: ContentCheck[] = [];
  // A link to a place on this same page opens as soon as it's published.
  const own =
    def.route && textOf(doc.data.slug) ? def.route.replace(":slug", textOf(doc.data.slug)) : null;
  for (const [field, f] of Object.entries(def.fields)) {
    const value = doc.data[field];
    if (f.kind === "richText") {
      let level = 1;
      const links = new Map<string, string>();
      const pictures = new Set<string>();
      const off = new Set<string>();
      const walk = (node: Node) => {
        if (node.type === "image" && blank(node.attrs?.alt)) pictures.add(String(node.attrs?.src));
        if (node.type === "plugin" && !broker.pluginIsOn(String(node.attrs?.plugin)))
          off.add(String(node.attrs?.plugin));
        if (node.type === "heading") {
          const next = Number(node.attrs?.level ?? 2);
          if (next > level + 1)
            found.push({
              what: "heading",
              field,
              text: textOf(node).trim(),
              level: next,
              after: level,
            });
          level = next;
        }
        if (node.type === "button") {
          const href = String(node.attrs?.href ?? "").trim();
          const text = textOf(node).trim();
          if (href) links.set(href, text);
          else found.push({ what: "button", field, text });
        }
        for (const mark of node.marks ?? [])
          if (mark.type === "link") {
            const href = String(mark.attrs?.href ?? "").trim();
            links.set(href, `${links.get(href) ?? ""}${String(node.text ?? "")}`);
          }
        if (Array.isArray(node.content)) for (const child of node.content) walk(child as Node);
      };
      if (value && typeof value === "object") walk(value as Node);
      for (const src of pictures) found.push({ what: "picture", field, src });
      for (const plugin of off) found.push({ what: "plugin", field, plugin });
      for (const [href, text] of links) {
        const path = ownPath(href, siteUrl);
        if (path === null || path.replace(/\/+$/, "") === own) continue;
        const leads = states.get(path) ?? whereTo(broker, p, path);
        states.set(path, leads);
        if (leads !== "opens") found.push({ what: "link", field, href, text: text.trim(), leads });
      }
    } else if (f.kind === "media" && typeof value === "string" && value) {
      const media = mediaOf(broker, p, value);
      if (media && blank(media.alt)) found.push({ what: "chosen-picture", field, media: value });
    }
  }
  if (!def.route) return found;

  const { data } = doc;
  const has = (name: string) => Boolean(def.fields[name]);
  const title = textOf(data[def.title ?? "title"]).trim();
  if (has("searchTitle") && blank(data.searchTitle) && title.length > longTitle)
    found.push({ what: "long-title", length: title.length });
  const summaries = summaryFields(def);
  if (summaries.length && summaries.every((name) => blank(data[name])))
    found.push({ what: "no-summary" });
  if (def.fields.cover?.kind === "media" && !data.cover)
    found.push({ what: "no-cover", field: "cover" });
  return found;
}

/** Any one of these will do as a summary. */
export const summaryFields = (def: TypeDef): string[] =>
  ["searchDescription", "excerpt", "description"].filter((name) => def.fields[name]);

function mediaOf(broker: Reading, p: Principal, id: string) {
  try {
    return broker.media(p, id);
  } catch {
    return null;
  }
}

/** The path a link opens on this site, or null when it goes somewhere else. */
function ownPath(href: string, siteUrl: string | undefined): string | null {
  // A link to a place on the same page.
  if (href.startsWith("#")) return null;
  const base = siteUrl ?? "http://this-site.invalid";
  try {
    const url = new URL(href, base);
    if (url.origin !== new URL(base).origin) return null;
    return decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
}

/** Addresses the site answers itself, whatever its content is. */
const always =
  /^\/(?:$|search$|(?:feed|sitemap)\.xml$|(?:robots|llms)\.txt$|(?:feed|rss)\/?$|(?:admin|account|media|api)(?:\/|$)|_)/;

function whereTo(broker: Reading, p: Principal, path: string): "opens" | "draft" | "nowhere" {
  if (always.test(path)) return "opens";
  const bare = path.replace(/\/+$/, "");
  try {
    for (const way of new Set([path, bare, `${bare}/`]))
      if (broker.resolvePath(p, way).kind !== "none") return "opens";
  } catch {
    // There's a page, though not one this person may read.
    return "opens";
  }
  // Posts are listed under their own address once a page is chosen as the home page.
  const posts = broker.types.post?.route?.replace(/\/:slug$/, "");
  if (bare === posts && broker.query(p, "site", { limit: 1 })[0]?.data.homePage) return "opens";
  for (const [type, def] of Object.entries(broker.types))
    if (isDraft(broker, p, type, def, bare)) return "draft";
  return "nowhere";
}

/** Whether an address belongs to something `p` may see that isn't published. */
function isDraft(broker: Reading, p: Principal, type: string, def: TypeDef, path: string): boolean {
  const [before, after] = def.route?.split(":slug") ?? [];
  if (before === undefined || after === undefined || !path.startsWith(before)) return false;
  const slug = path.slice(before.length, path.length - after.length);
  if (!slug || slug.includes("/") || !path.endsWith(after)) return false;
  if (!broker.may(p, "readDrafts", { type })) return false;
  return broker.query(p, type, { drafts: true, where: { slug }, limit: 1 }).length > 0;
}
