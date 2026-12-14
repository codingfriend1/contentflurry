import { z } from "zod";
import { type FieldDef, f, fieldToZod } from "./fields.ts";

export interface TypeDef {
  kind: "collection" | "singleton";
  fields: Record<string, FieldDef>;
  /** URL pattern such as `/blog/:slug`; absent for types without public pages. */
  route?: string;
  /** Field used as the document's label. */
  title?: string;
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

/** Field names a route pattern needs, e.g. `/blog/:slug` → ["slug"]. */
export function routeParams(pattern: string): string[] {
  return [...pattern.matchAll(/:([a-zA-Z_]\w*)/g)].map((m) => m[1] as string);
}

export const builtInTypes: Record<string, TypeDef> = {
  page: type.collection({
    route: "/:slug",
    title: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ from: "title", unique: true, required: true }),
      body: f.richText(),
      parent: f.reference("page"),
      excerpt: f.text({ multiline: true }),
      cover: f.media({ accept: ["image/*"] }),
    },
  }),
  post: type.collection({
    route: "/blog/:slug",
    title: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ from: "title", unique: true, required: true }),
      excerpt: f.text({ multiline: true }),
      body: f.richText(),
      cover: f.media({ accept: ["image/*"] }),
      author: f.reference("person"),
      categories: f.reference("category", { many: true }),
      tags: f.reference("tag", { many: true }),
      publishedAt: f.datetime({ indexed: true }),
      featured: f.boolean(),
    },
  }),
  person: type.collection({
    title: "name",
    fields: { name: f.text({ required: true }), slug: f.slug(), bio: f.text({ multiline: true }) },
  }),
  category: type.collection({
    route: "/category/:slug",
    title: "name",
    fields: {
      name: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      description: f.text({ multiline: true }),
    },
  }),
  tag: type.collection({
    route: "/tag/:slug",
    title: "name",
    fields: { name: f.text({ required: true }), slug: f.slug({ required: true, unique: true }) },
  }),
  navigation: type.collection({
    title: "name",
    fields: {
      name: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      items: f.json(),
    },
  }),
  site: type.singleton({
    title: "title",
    fields: {
      title: f.text({ required: true }),
      tagline: f.text(),
      timezone: f.text(),
      logo: f.media({ accept: ["image/*"] }),
    },
  }),
};
