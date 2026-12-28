import { fieldToZod } from "@contentflurry/collections/validation";
import { z } from "zod";
import type { FieldDef } from "./f.ts";

/**
 * A kind of content, as a site's settings file or a plugin describes it, under the name code uses
 * for several of them, such as `products`.
 *
 *     products: { label: "Products", one: "Product", route: "/shop/:slug", fields: { … } }
 */
export interface ContentType {
  /** What the admin calls several of them, such as "Products". Default: made from the key. */
  label?: string;
  /** What it calls one, such as "Product". */
  one?: string;
  /** Which field names an item in lists and search, such as `title`. */
  titleField?: string;
  /**
   * It's written and published like a post, with drafts and versions, though it has no pages, such as
   * testimonials a theme shows. A type with a `route` always is.
   */
  drafts?: boolean;
  /** Each one has a page at this address, such as `/shop/:slug`. */
  route?: string;
  /** There's only one, such as the site's settings. It has no `route`. */
  single?: boolean;
  /**
   * How many one person can add in a while, such as `{ most: 5, minutes: 10 }`, for what strangers
   * add: reviews, messages. Whoever manages the site isn't counted.
   */
  rateLimit?: RateLimit;
  fields: Record<string, FieldDef>;
}

/** A kind of content a plugin brings. */
export interface PluginContentType extends Omit<ContentType, "single"> {
  /**
   * Where the owner finds it. `admin`, the default, puts it under Content, where people add and edit
   * it in a form made from its fields. `plugin` puts it under Plugins, to read, download and clear
   * out: the plugin fills it itself, such as with messages from a form. It says nothing about who may
   * see it, or whether it's published.
   */
  managedBy?: "admin" | "plugin";
}

/** Why a type can't be used because of a field with `explicit`, or null. What names an item always shows. */
export const explicitProblem = (def: ContentType): string | null => {
  const title = def.titleField ?? "title";
  return def.fields[title]?.explicit
    ? `${title} names each item, which always shows, so it can't be explicit: name items by another field with titleField`
    : null;
};

export interface RateLimit {
  most: number;
  minutes: number;
}

/** Why a limit can't be used, or null. */
export const rateLimitProblem = (limit: unknown): string | null => {
  const { most, minutes } = (typeof limit === "object" && limit !== null ? limit : {}) as Partial<
    Record<string, unknown>
  >;
  const whole = (n: unknown, top: number) =>
    Number.isInteger(n) && Number(n) >= 1 && Number(n) <= top;
  return whole(most, 10_000) && whole(minutes, 10_080)
    ? null
    : "write it as { most, minutes }: whole numbers, at most 10000 of them in up to 10080 minutes (a week)";
};

/** Whether a type has many items, such as posts, rather than one, such as the site's settings. */
export const isCollection = (def: ContentType | undefined): boolean =>
  def !== undefined && !def.single;

export const type = {
  collection: (def: Omit<ContentType, "single">): ContentType => def,
  singleton: (def: Omit<ContentType, "single" | "route">): ContentType => ({
    single: true,
    ...def,
  }),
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
