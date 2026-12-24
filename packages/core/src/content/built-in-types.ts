import { type ContentType, f, type } from "@contentflurry/schema";

/*
 * The kinds of content every site has, described with the same words as any other kind. A site, a
 * theme or a plugin can add fields to them, never take any away.
 */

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
export const pageType = (prefix: string): ContentType =>
  type.collection({
    route: `/${prefix}/:slug`,
    titleField: "title",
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

export const builtInTypes: Record<string, ContentType> = {
  pages: type.collection({
    label: "Pages",
    one: "Page",
    route: "/:slug",
    titleField: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ from: "title", unique: true, required: true }),
      body: f.richText(),
      parent: f.reference("pages"),
      excerpt: f.text({ multiline: true }),
      cover: f.media({ accept: ["image/*"] }),
      ...seoFields,
    },
  }),
  posts: type.collection({
    label: "Posts",
    one: "Post",
    route: "/blog/:slug",
    titleField: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ from: "title", unique: true, required: true }),
      excerpt: f.text({ multiline: true }),
      body: f.richText(),
      cover: f.media({ accept: ["image/*"] }),
      categories: f.reference("categories", { many: true }),
      tags: f.reference("tags", { many: true }),
      publishedAt: publishedAt(),
      featured: f.boolean(),
      ...seoFields,
    },
  }),
  categories: type.collection({
    label: "Categories",
    one: "Category",
    route: "/category/:slug",
    titleField: "name",
    fields: {
      name: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      description: f.text({ multiline: true }),
      postOrder: postOrder(),
    },
  }),
  tags: type.collection({
    label: "Tags",
    one: "Tag",
    route: "/tag/:slug",
    titleField: "name",
    fields: {
      name: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      description: f.text({ multiline: true }),
      postOrder: postOrder(),
    },
  }),
  menus: type.collection({
    label: "Menus",
    one: "Menu",
    titleField: "name",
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
  branding: type.singleton({
    titleField: "title",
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
      homePage: f.reference("pages", {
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
      // The order of all of each type, by type: { posts: [ids] }. Put in order on each type's page,
      // not with the settings.
      orders: f.json({ label: "Order of each kind of content" }),
    },
  }),
};
