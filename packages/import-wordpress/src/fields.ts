import { slugify } from "@contentflurry/collections";
import { type Data, type EventName, typeName } from "@contentflurry/core";
import { type FieldDef, f, linksTo } from "@contentflurry/schema";
import { htmlToText } from "@contentflurry/text";
import { fromZoned } from "@contentflurry/time-zones";
import { readPhp } from "./php.ts";
import { plainText } from "./plain-text.ts";
import type { KindChoice, OldField, WordPressSite, WpItem } from "./wordpress.ts";

// Custom fields of an old site (D-164). WordPress keeps each as a name and some text, and nothing
// says what kind it is, so that comes from Advanced Custom Fields when it was used, or from a look at
// the values.

/** A custom field the old site had, with what we'd suggest for it. */
export interface FoundField {
  /** What it was called there. */
  key: string;
  /** The field it would become. */
  field: FieldDef & { label: string };
  /** Everything that has something in it. */
  items: WpItem[];
  example: string;
  /** Someone filled it in there. Otherwise it looks like something a plugin kept for itself. */
  wanted: boolean;
  /** A field every site has that it fits in, such as the description in search results. */
  fits?: string;
  /** It counts hearts or likes, so it can go to a plugin that does. */
  likes: boolean;
}

/**
 * What to do with one: put it in a field there is, in a new one, or with what visitors press. With
 * `link`, what was chosen in it becomes content of that type, and a new field links to it. `about` is
 * the field of that type for what the old site said about each, where it isn't the excerpt.
 */
export type FieldChoice =
  | { into: string }
  | { add: FieldDef }
  | { link: KindChoice; about?: string }
  | { event: EventName };

/** Everything that could be chosen in a field, or `null` when anything could be written in it. */
export function optionsOf(site: WordPressSite, { key, field }: FoundField): WpItem[] | null {
  const group = site.groups?.[key];
  if (group?.length) return group;
  if (field.kind !== "choice") return null;
  const taken = new Set<string>();
  return Object.values(field.choices).map((name) => {
    // Two names can look the same in an address, or have nothing that fits in one.
    const start = slugify(name) || "item";
    let slug = start;
    for (let n = 2; taken.has(slug); n++) slug = `${start}-${n}`;
    taken.add(slug);
    return { id: name, slug, name, title: { rendered: name }, link: "" };
  });
}

/** A count of likes, such as `_post_like_count`. Not one of ratings, which says nothing about how good. */
const likeCount = /(^|[_-])(hearts?|likes?|loves?|claps?|applause|kudos)([_-]|$)/i;
const wholeNumber = /^\d{1,9}$/;

/** WordPress's own notes and what well-known plugins keep beside a post, which nobody typed. Ratings are counted by plugins too. */
const bookkeeping =
  /^(_|wp_|rmp_|ratings_(users|score|average)$|(.*_)?ratings?_(count|sum|avg|average|total|votes)$|(.*_)?(avg|average)_ratings?$|rank_math_|yoast|aioseo|seopress|jetpack|elementor|et_|wpb_|vc_|fusion|avada|astra|ast-|site-|theme-|ocean_|neve_|generate|kadence|litespeed|rocket_|inline_featured_image|spay_|dsq_|sharing_|switch_like|amp_|om_|ti_|sbg_|slide_template|classic-editor|pmpro|wc_|woocommerce|enclosure|(.*_)?(views?|hits?)(_?count)?$|(.*_)?(likes?|shares?|votes?)_?count$)/i;
/** Two things many sites have written with care, and that have a place here. */
const described: Record<string, string> = {
  _yoast_wpseo_metadesc: "searchDescription",
  rank_math_description: "searchDescription",
};

const isRow = (key: string, fields: Readonly<Record<string, string>>) => {
  for (const { index } of key.matchAll(/_\d+_/g))
    if (index && Object.hasOwn(fields, key.slice(0, index))) return key.slice(0, index);
  return null;
};

const listOf = (value: string): string[] | null => {
  const list = value.startsWith("a:") ? readPhp(value) : undefined;
  if (!(list instanceof Map)) return null;
  const all = [...list.values()];
  return all.every((v) => typeof v === "string" || typeof v === "number") ? all.map(String) : null;
};

const numeric = /^-?\d+(\.\d+)?$/;
const day = /^(19|20)\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;
const moment = /^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d(?::\d\d)?))?$/;
const markup = /<(p|br|a|ul|ol|li|strong|em|b|i|h[1-6]|blockquote|img|div|span)\b[^>]*>/i;

/** The kind of field Advanced Custom Fields says it is, or `null` when it has no place here yet. */
function toldKind(old: OldField, label: string): FieldDef | null | undefined {
  const { kind, choices, many } = old;
  const several = many ? { many: true as const } : {};
  switch (kind) {
    case "text":
    case "email":
    case "color_picker":
    case "time_picker":
    case "password":
      return f.text({ label });
    case "textarea":
      return f.text({ label, multiline: true });
    case "wysiwyg":
      return f.richText({ label });
    case "number":
    case "range":
      return f.number({ label });
    case "true_false":
      return f.boolean({ label });
    case "date_picker":
    case "date_time_picker":
      return f.datetime({ label });
    case "url":
    case "link":
    case "oembed":
      return f.url({ label });
    case "image":
      return f.media({ label });
    case "select":
    case "radio":
    case "button_group":
    case "checkbox":
      return choices && Object.keys(choices).length
        ? { kind: "choice", choices, label, ...several }
        : undefined;
    case undefined:
    case "post_object":
    case "relationship":
    case "page_link":
      return undefined;
    default:
      return null;
  }
}

/** The kind of field that holds all these values. */
function seenKind(values: string[], old: OldField | undefined, site: WordPressSite, label: string) {
  const every = (test: RegExp) => values.every((v) => test.test(v));
  const ids = (known: readonly { id: number | string }[]) => {
    const all = new Set(known.map((k) => String(k.id)));
    return (value: string) => all.has(value);
  };
  const lists = values.map(listOf);
  const flat = lists.every((l) => l !== null) ? lists.flat() : null;
  const chosen = flat ?? (old ? values : []);
  if (chosen.length && chosen.every((v) => numeric.test(v)))
    for (const [to, known] of [
      ["posts", site.posts],
      ["pages", site.pages],
      ...site.kinds.map((kind) => [kind.type, kind.items] as const),
    ] as const)
      if (chosen.every(ids(known)))
        return f.reference(to, { label, ...(flat ? { many: true } : {}) });
  if (flat) {
    const different = [...new Set(flat)];
    return different.length <= 100 && different.every((v) => v && v.length <= 80)
      ? f.choice(different, { label, many: true })
      : f.text({ label });
  }
  if (values.some((v) => v.startsWith("a:") && readPhp(v) !== undefined)) return null;
  if (old && every(/^\d+$/) && values.every(ids(site.media.filter(isImage))))
    return f.media({ label });
  if (old && every(/^[01]$/)) return f.boolean({ label });
  if (every(day) || every(moment)) return f.datetime({ label });
  if (every(numeric)) return f.number({ label });
  if (every(/^https?:\/\/\S+$/i))
    return values.every((v) => site.media.some((m) => isImage(m) && m.source_url === v))
      ? f.media({ label })
      : f.url({ label });
  if (values.some((v) => markup.test(v))) return f.richText({ label });
  return f.text({
    label,
    ...(values.some((v) => v.length > 120 || v.includes("\n")) ? { multiline: true } : {}),
  });
}

const isImage = (m: { mime_type: string }) => m.mime_type.startsWith("image/");

/** Everything that was written there. */
export const everythingIn = (site: WordPressSite): WpItem[] => [
  ...site.posts,
  ...site.pages,
  ...site.categories,
  ...site.tags,
  ...site.kinds.flatMap((kind) => kind.items),
];

/**
 * The custom fields of some of it, the ones used most first. A field that links to a kind of the old
 * site says so with that kind's name there.
 */
export function fieldsOf(
  site: WordPressSite,
  from: readonly WpItem[] = everythingIn(site),
): { fields: FoundField[]; notes: string[] } {
  const used = new Map<string, { item: WpItem; value: string }[]>();
  const rows = new Map<string, Set<WpItem>>();
  for (const item of from)
    for (const [key, value] of Object.entries(item.fields ?? {})) {
      const kept = !key.startsWith("_") || described[key] || likeCount.test(key);
      if (!value.trim() || key === "footnotes" || !kept) continue;
      const row = isRow(key, item.fields ?? {});
      if (row) rows.set(row, (rows.get(row) ?? new Set()).add(item));
      else used.set(key, [...(used.get(key) ?? []), { item, value }]);
    }
  const left = new Map([...rows].map(([key, items]) => [key, items.size]));
  const fields = [...used].flatMap(([key, all]): FoundField[] => {
    if (rows.has(key)) return [];
    const old = site.oldFields?.[key];
    const values = all.map((u) => u.value);
    const likes = likeCount.test(key) && values.every((v) => wholeNumber.test(v.trim()));
    if (key.startsWith("_") && !described[key] && !likes) return [];
    const label = (old?.label || typeName(key.replace(/^[_-]+/, ""))).trim().slice(0, 60) || key;
    const told = old && toldKind(old, label);
    const field = told === undefined ? seenKind(values, old, site, label) : told;
    if (!field) {
      left.set(key, all.length);
      return [];
    }
    return [
      {
        key,
        field: { ...field, label },
        items: all.map((u) => u.item),
        example: plainText((listOf(values[0] ?? "") ?? values).slice(0, 1).join()).slice(0, 100),
        wanted: Boolean(old) || likes || !bookkeeping.test(key),
        likes,
        ...(described[key] ? { fits: described[key] } : {}),
      },
    ];
  });
  return {
    fields: fields.sort(
      (a, b) => Number(b.wanted) - Number(a.wanted) || b.items.length - a.items.length,
    ),
    notes: [...left].map(
      ([key, n]) =>
        `The custom field “${key}” stayed behind, because it holds a list of its own or a kind of thing there's no field for yet. ${n === 1 ? "One item has" : `${n} items have`} something in it.`,
    ),
  };
}

/** Long text keeps its lines, whether they were typed or written as HTML. */
const linesOf = (text: string) =>
  markup.test(text)
    ? plainText(text)
    : text.replace(/\r\n?/g, "\n").split("\n").map(htmlToText).join("\n").trim();

/** What a value is turned into, with what was imported around it. */
export interface FieldContext {
  zone: string;
  image(idOrUrl: string): string | undefined;
  /** The item here that was this number there. */
  item(type: string, id: string): string | undefined;
  link(href: string): string;
  rich(text: string): unknown;
}

/** An old value as this field keeps it, or `undefined` when it doesn't fit. */
export function convertField(field: FieldDef, value: string, ctx: FieldContext): unknown {
  const php = /^[asidbN][:;]/.test(value) ? readPhp(value) : undefined;
  const list = listOf(value) ?? [value];
  const said = value.trim();
  switch (field.kind) {
    case "text": {
      const text = php instanceof Map ? list.join(", ") : value;
      if (php instanceof Map && !listOf(value)) return undefined;
      const plain = field.multiline ? linesOf(text) : htmlToText(text);
      return field.maxLength && plain.length > field.maxLength ? undefined : plain || undefined;
    }
    case "richText":
      return php instanceof Map ? undefined : ctx.rich(value);
    case "number":
      return numeric.test(said) ? Number(said) : undefined;
    case "boolean":
      return /^(1|true|yes|on)$/i.test(said)
        ? true
        : /^(0|false|no|off)$/i.test(said)
          ? false
          : undefined;
    case "datetime": {
      const [, date, time] =
        moment.exec(said.replace(day, (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`)) ??
        [];
      if (!date || Number.isNaN(Date.parse(date))) return undefined;
      // A day without a time is its noon, so it's the same day wherever the site's clock is.
      return fromZoned(`${date}T${time ?? "12:00"}`, ctx.zone).toISOString();
    }
    case "url": {
      const url = php instanceof Map ? String(php.get("url") ?? "") : said;
      return /^https?:\/\/\S+$/i.test(url) ? ctx.link(url) : undefined;
    }
    case "media":
      return ctx.image(String(php instanceof Map ? (php.get("id") ?? php.get("ID") ?? "") : said));
    case "choice": {
      const ids = list.flatMap((v) => {
        const found = Object.entries(field.choices).find(
          ([id, words]) => id === v || words.toLowerCase() === v.trim().toLowerCase(),
        );
        return found ? [found[0]] : [];
      });
      if (!ids.length) return undefined;
      return field.many ? ids : ids[0];
    }
    case "reference": {
      const ids = list.flatMap((v) => ctx.item(linksTo(field)[0] ?? "", v) ?? []);
      if (!ids.length) return undefined;
      return field.many ? ids : ids[0];
    }
    default:
      return undefined;
  }
}

/** Whether there's nothing in a field yet. */
export const isBlank = (data: Data, name: string): boolean => {
  const value = data[name];
  return (
    value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)
  );
};
