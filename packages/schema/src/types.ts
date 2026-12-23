import { z } from "zod";
import type { FieldDef } from "./f.ts";
import { fieldToZod } from "./fields.ts";

export interface TypeDef {
  kind: "collection" | "singleton";
  fields: Record<string, FieldDef>;
  /** URL pattern such as `/blog/:slug`; absent for types without public pages. */
  route?: string;
  /**
   * What's live is for anyone to read, and for themes to show, though it has no pages of its own: such
   * as videos from another site, or testimonials. A type with a `route` is already.
   */
  shown?: boolean;
  /** Field used as the document's label. */
  title?: string;
  /** What people call several of them, and one, such as "Products" and "Product". */
  label?: string;
  one?: string;
}

/**
 * A kind of content, as a site's settings file or a plugin describes it, under the name code uses
 * for several of them, such as `products`. The site reads it as a `TypeDef` with `toTypeDef`.
 *
 *     products: { label: "Products", one: "Product", url: "/shop/:slug", fields: { … } }
 */
export interface ContentType {
  /** What the admin calls several of them, such as "Products". Default: made from the key. */
  label?: string;
  /** What it calls one, such as "Product". */
  one?: string;
  /** Which field names an item in lists and search, such as `title`. */
  titleField?: string;
  /** Anyone can read the live ones, and themes can show them, though they have no pages. */
  public?: boolean;
  /** Each one has a page at this address, such as `/shop/:slug`, so they're public too. */
  url?: string;
  /** There's only one, such as the site's settings. It has no `url`. */
  single?: boolean;
  fields: Record<string, FieldDef>;
}

export function toTypeDef(t: ContentType): TypeDef {
  const def: TypeDef = { kind: t.single ? "singleton" : "collection", fields: t.fields };
  if (t.url !== undefined) def.route = t.url;
  if (t.public) def.shown = true;
  if (t.titleField !== undefined) def.title = t.titleField;
  if (t.label !== undefined) def.label = t.label;
  if (t.one !== undefined) def.one = t.one;
  return def;
}

export const type = {
  collection: (def: Omit<TypeDef, "kind">): TypeDef => ({ kind: "collection", ...def }),
  singleton: (def: Omit<TypeDef, "kind" | "route">): TypeDef => ({ kind: "singleton", ...def }),
};

export function typeToZod(def: TypeDef): z.ZodObject {
  const shape: Record<string, z.ZodType> = {};
  for (const [name, field] of Object.entries(def.fields)) shape[name] = fieldToZod(field);
  return z.strictObject(shape);
}

/** What a new item starts with, before anyone writes in it. */
export function startingData(def: TypeDef): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(def.fields).flatMap(([name, field]) =>
      "default" in field && field.default !== undefined ? [[name, field.default]] : [],
    ),
  );
}

/** Field names a route pattern needs, e.g. `/blog/:slug` → ["slug"]. */
export function routeParams(pattern: string): string[] {
  return [...pattern.matchAll(/:([a-zA-Z_]\w*)/g)].map((m) => m[1] as string);
}
