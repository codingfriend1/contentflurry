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

/** Fonts a design can pick. Themes ship the web fonts they support (e.g. Source Serif 4). */
export const fontChoices = [
  "Theme default",
  "System sans-serif",
  "Georgia",
  "Source Serif 4",
] as const;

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
  // Design tokens every theme reads as CSS variables (see `designCss` in core). Versioned like
  // content, so a design change can be previewed, published and rolled back.
  design: type.singleton({
    title: "accentColor",
    fields: {
      // Values for the settings the theme declares in theme.json, by name (see `parseThemeOptions`
      // in core). The color and font fields below are from before themes declared their own.
      // Each theme's settings, by theme id: { editorial: { header: "centered" }, ... }.
      themeSettings: f.json({ label: "Theme settings" }),
      // Settings saved before each theme kept its own; read until the owner saves again.
      options: f.json({ label: "Theme options" }),
      accentColor: f.text({ label: "Accent color", help: "Links and buttons, e.g. #2459a6" }),
      headingColor: f.text({ label: "Heading color", help: "e.g. #1b2a41" }),
      textColor: f.text({ label: "Text color", help: "e.g. #27313d" }),
      backgroundColor: f.text({ label: "Background color", help: "e.g. #ffffff" }),
      surfaceColor: f.text({ label: "Panel color", help: "Cards and boxes, e.g. #f3f6fb" }),
      quoteColor: f.text({
        label: "Quote line color",
        help: "The bar beside quotes, e.g. #3f7229",
      }),
      headingFont: f.enum(fontChoices, { label: "Heading font" }),
      articleFont: f.enum(fontChoices, { label: "Article text font" }),
      uiFont: f.enum(fontChoices, { label: "Menus and labels font" }),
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
