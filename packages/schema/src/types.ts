import { z } from "zod";
import { type FieldDef, f } from "./f.ts";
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
  /**
   * Each item is about one person, such as an order (D-211, D-213). `email` is the field with their
   * address, and `fields` the others about them, such as their name. Items are in that person's export.
   * When they're erased, or `days` after the item last changed, those fields are taken out of every
   * version and the rest stays. Fields in `forTax`, such as a business buyer's name on an invoice, stay
   * until the law where the site is no longer needs the record, as the owner sets it.
   */
  personal?: { email: string; days: number; fields?: string[]; forTax?: string[] };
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

/** How dates look on the site, each written as the last day of 2026. */
export const dateStyles = [
  "December 31, 2026",
  "31 December 2026",
  "Dec 31, 2026",
  "31 Dec 2026",
  "2026-12-31",
] as const;

const seo = { group: "Search engines" };
const seoFields = {
  searchTitle: f.text({
    ...seo,
    label: "Title in search results",
    help: "Leave empty to use the title.",
  }),
  searchDescription: f.text({
    ...seo,
    multiline: true,
    label: "Description in search results",
    help: "One or two sentences, about 150 letters. Leave empty to use the excerpt, or the start of the text.",
  }),
  hideFromSearch: f.boolean({
    ...seo,
    label: "Keep this out of search engines",
    help: "Anyone with the address can still open it. It can take search engines a few weeks to notice.",
  }),
};
const publishedAt = () =>
  f.datetime({
    indexed: true,
    help: "The date readers see. Leave it empty to use the moment it goes live.",
  });
const dates = { group: "Dates" };
/** The ids of the posts filed under something, in the order its owner put them. Empty goes by date. */
const postOrder = (label = "Order of its posts") => f.json({ label });

/** A kind of content made in the admin, such as a book at `/books/:slug`. The site adds its own fields. */
export const pageType = (prefix: string): TypeDef =>
  type.collection({
    route: `/${prefix}/:slug`,
    title: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ from: "title", unique: true, required: true }),
      excerpt: f.text({ multiline: true }),
      body: f.richText(),
      cover: f.media({ accept: ["image/*"] }),
      publishedAt: publishedAt(),
      ...seoFields,
    },
  });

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
      ...seoFields,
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
      categories: f.reference("category", { many: true }),
      tags: f.reference("tag", { many: true }),
      publishedAt: publishedAt(),
      featured: f.boolean(),
      ...seoFields,
    },
  }),
  category: type.collection({
    route: "/category/:slug",
    title: "name",
    fields: {
      name: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      description: f.text({ multiline: true }),
      postOrder: postOrder(),
    },
  }),
  tag: type.collection({
    route: "/tag/:slug",
    title: "name",
    fields: {
      name: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      description: f.text({ multiline: true }),
      postOrder: postOrder(),
    },
  }),
  navigation: type.collection({
    title: "name",
    fields: {
      name: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      items: f.json(),
    },
  }),
  // Versioned like content, so a design change can be previewed, published and rolled back.
  design: type.singleton({
    fields: {
      // Values for the settings each theme declares in its theme.json, by theme id:
      // { editorial: { header: "centered" }, ... }.
      themeSettings: f.json({ label: "Theme settings" }),
    },
  }),
  site: type.singleton({
    title: "title",
    fields: {
      title: f.text({ required: true, label: "Site name" }),
      tagline: f.text({ help: "What the site is about, in a few words." }),
      logo: f.media({ accept: ["image/*"] }),
      icon: f.media({
        accept: ["image/*"],
        label: "Browser icon",
        help: "The small picture on a browser tab. Use a square one, at least 48 by 48 pixels.",
      }),
      timezone: f.text({
        ...dates,
        format: "timeZone",
        label: "Time zone",
        help: "Decides the day shown on a post, and when scheduled posts go live.",
      }),
      dateStyle: f.choice(dateStyles, { ...dates, label: "How dates look" }),
      homePage: f.reference("page", {
        group: "Home page",
        label: "Show this page first",
        help: "Leave empty for the theme's own home page. If you choose one, your posts are listed where their addresses start, such as /blog.",
      }),
      homeTitle: f.text({
        ...seo,
        label: "Title of the home page in search results",
        help: "Leave empty to use the site's name and tagline.",
      }),
      homeDescription: f.text({
        ...seo,
        multiline: true,
        label: "Description of the home page in search results",
        help: "One or two sentences, about 150 letters. Leave empty to use the tagline.",
      }),
      shareImage: f.media({
        ...seo,
        accept: ["image/*"],
        label: "Picture for shared links",
        help: "Shown when someone shares a page that has no cover. 1200 by 630 pixels works best.",
      }),
      hideFromSearch: f.boolean({
        ...seo,
        label: "Ask search engines not to list this site",
        help: "For a site that isn't ready yet. Anyone with the address can still open it.",
      }),
      // Put in order on the Posts page, not with the settings.
      postOrder: postOrder("Order of all posts"),
    },
  }),
};
