import { z } from "zod";
import type { FieldDef } from "./f.ts";
import { fieldToZod } from "./fields.ts";

/**
 * A kind of content, as a site's settings file or a plugin describes it, under the name code uses
 * for several of them, such as `products`.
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

/** Why a type can't be used because of a field with `explicit`, or null. What names an item always shows. */
export const explicitProblem = (def: ContentType): string | null => {
  const title = def.titleField ?? "title";
  return def.fields[title]?.explicit
    ? `${title} names each item, which always shows, so it can't be explicit: name items by another field with titleField`
    : null;
};

/** Whether a type has many items, such as posts, rather than one, such as the site's settings. */
export const isCollection = (def: ContentType | undefined): boolean =>
  def !== undefined && !def.single;

export const type = {
  collection: (def: Omit<ContentType, "single">): ContentType => def,
  singleton: (def: Omit<ContentType, "single" | "url">): ContentType => ({ single: true, ...def }),
};

export function typeToZod(def: ContentType): z.ZodObject {
  const shape: Record<string, z.ZodType> = {};
  for (const [name, field] of Object.entries(def.fields)) shape[name] = fieldToZod(field);
  return z.strictObject(shape);
}

/** What a new item starts with, before anyone writes in it. */
export function startingData(def: ContentType): Record<string, unknown> {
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
