import {
  ContentFlurryError,
  type Data,
  fromZoned,
  markdownToDoc,
  slugify,
  toZoned,
} from "@contentflurry/core";
import { moneyFromText, type TypeDef } from "@contentflurry/schema";
import { normalizeDoc } from "../editor/normalize.ts";
import { siteZone } from "./dates.ts";

/** Put the descriptions typed next to "This picture has no description" on those pictures. */
export function describePictures(data: Data, body: Record<string, unknown>): Data {
  for (const [key, typed] of Object.entries(body)) {
    const [, field, src] = /^_alt:([^:]+):(.+)$/s.exec(key) ?? [];
    const alt = typeof typed === "string" ? typed.trim().slice(0, 500) : "";
    if (!field || !alt || !Object.hasOwn(data, field)) continue;
    const walk = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(walk);
      if (!node || typeof node !== "object") return node;
      const n = node as { type?: unknown; attrs?: Data; content?: unknown };
      if (n.type === "image" && n.attrs?.src === src && !String(n.attrs?.alt ?? "").trim())
        return { ...n, attrs: { ...n.attrs, alt } };
      return n.content ? { ...n, content: walk(n.content) } : n;
    };
    data[field] = walk(data[field]);
  }
  return data;
}

export function readFields(def: TypeDef, body: Record<string, string | string[] | File>): Data {
  const data: Data = {};
  for (const [name, field] of Object.entries(def.fields)) {
    if (body[`${name}__theme`] === "1" && body[name] === body[`${name}__shown`]) {
      data[name] = null;
      continue;
    }
    if (name === "items" && body.menu_rows === "1") {
      data[name] = readMenu(body);
      continue;
    }
    // Only a form with the order in it changes it, so the site's settings leave it alone.
    if (name === "postOrder") {
      if (body.post_order === "1") data[name] = readPostOrder(body);
      continue;
    }
    const raw = body[name];
    const str = typeof raw === "string" ? raw : undefined;
    switch (field.kind) {
      case "richText": {
        // The visual editor sends JSON (validated against the schema on save); the Markdown box text.
        const json = body[`${name}__json`];
        if (typeof json === "string" && json) {
          try {
            data[name] = normalizeDoc(JSON.parse(json));
          } catch {
            throw new ContentFlurryError("CF-DOC009", { field: name });
          }
        } else data[name] = str?.trim() ? markdownToDoc(str) : null;
        break;
      }
      case "boolean":
        data[name] = [raw].flat().at(-1) === "true";
        break;
      case "number":
        data[name] = !str
          ? null
          : field.currency
            ? (moneyFromText(str, field.currency) ?? Number.NaN)
            : Number(str);
        break;
      case "datetime": {
        // The box shows minutes only; an untouched date keeps its seconds.
        const zone = siteZone.getStore() ?? "UTC";
        const was = body[`${name}__was`];
        if (str && typeof was === "string" && was && toZoned(was, zone) === str) {
          data[name] = was;
          break;
        }
        data[name] = str ? fromZoned(str, zone).toISOString() : null;
        break;
      }
      case "choice":
      case "reference":
        data[name] = field.many
          ? ([] as unknown[])
              .concat(raw ?? [])
              .map(String)
              .filter(Boolean)
          : str || null;
        break;
      case "media": {
        // The picker sends a bare id; a many-image field still sends JSON.
        const raw = str?.trim() ?? "";
        data[name] = !raw ? null : /^["[{]/.test(raw) ? (JSON.parse(raw) as unknown) : raw;
        break;
      }
      case "json":
        data[name] = str?.trim() ? (JSON.parse(str) as unknown) : null;
        break;
      default:
        data[name] = str === "" && !field.required ? null : (str ?? null);
    }
  }
  // An address typed as words ("My first post") is tidied up instead of refused.
  for (const [name, field] of Object.entries(def.fields))
    if (field.kind === "slug" && typeof data[name] === "string")
      data[name] = slugify(data[name]) || data[name];
  // An empty address is made from the field it follows (usually the title), as people expect.
  for (const [name, field] of Object.entries(def.fields)) {
    if (
      field.kind !== "slug" ||
      !field.from ||
      (typeof data[name] === "string" && data[name] !== "")
    )
      continue;
    const made = slugify(String(data[field.from] ?? ""));
    if (made) data[name] = made;
  }
  return data;
}

interface MenuItem {
  label: string;
  url?: string;
  children?: MenuItem[];
}

/** The stored menu as rows: top-level links, each followed by its dropdown links. */
export function flattenMenu(value: unknown): { label: string; url: string; level: number }[] {
  const items = Array.isArray(value) ? (value as MenuItem[]) : [];
  return items.flatMap((item) => [
    { label: String(item.label ?? ""), url: String(item.url ?? ""), level: 0 },
    ...(item.children ?? []).map((c) => ({
      label: String(c.label ?? ""),
      url: String(c.url ?? ""),
      level: 1,
    })),
  ]);
}

/** The posts in the order their numbers say, or null to go by date. */
function readPostOrder(body: Record<string, string | string[] | File>): string[] | null {
  if (body.order_on !== "1") return null;
  const list = (k: string) => [body[k] ?? []].flat().map(String);
  const places = list("order_place");
  const rows = list("order_id").map((id, i) => ({ id, place: Number(places[i]) || i + 1 }));
  const ids = rows.sort((a, b) => a.place - b.place).map((r) => r.id);
  return ids.length ? [...new Set(ids)] : null;
}

/** Rows back into the stored menu: sorted by their order number; a dropdown row joins the link above. */
function readMenu(body: Record<string, string | string[] | File>): MenuItem[] {
  const list = (k: string) => [body[k] ?? []].flat().map((v) => (typeof v === "string" ? v : ""));
  const labels = list("menu_label");
  const urls = list("menu_url");
  const levels = list("menu_level");
  const orders = list("menu_order");
  const rows = labels
    .map((label, i) => ({
      label: label.trim(),
      url: (urls[i] ?? "").trim(),
      level: levels[i] === "1" ? 1 : 0,
      order: Number(orders[i]) || i + 1,
      i,
    }))
    .filter((r) => r.label)
    .sort((a, b) => a.order - b.order || a.i - b.i);
  const menu: MenuItem[] = [];
  for (const r of rows) {
    const item: MenuItem = { label: r.label, ...(r.url ? { url: r.url } : {}) };
    const parent = menu.at(-1);
    if (r.level === 1 && parent) parent.children = [...(parent.children ?? []), item];
    else menu.push(item);
  }
  return menu;
}
