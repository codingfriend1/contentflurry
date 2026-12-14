# Editorial theme

A magazine-style theme: a home page with a lead story, topics and the latest articles; long-form articles with a table of contents; category and tag archives; a search page; and a header menu with dropdowns (from the `main` navigation menu).

Colors and fonts come from the site's design settings, not from this folder, so you can change them without editing the theme.

## Books (optional)

If your site has books, define a `book` type in `contentflurry.config.ts`. The theme then shows a **Books** shelf on the home page and lists every book on a page whose slug is `books`, after that page's own text.

```ts
export default {
  theme: "@contentflurry/theme-editorial",
  types: {
    book: {
      kind: "collection",
      title: "title",
      fields: {
        title: { kind: "text", required: true },
        slug: { kind: "slug", indexed: true, unique: true },
        cover: { kind: "media", accept: ["image/*"] },
        tagline: { kind: "text" }, // one line under the title
        description: { kind: "text", multiline: true }, // blank lines start new paragraphs
        link: { kind: "url" }, // where to buy or read it
        linkLabel: { kind: "text" }, // e.g. "Buy on Amazon"
        formats: { kind: "text" }, // e.g. "Kindle, paperback and audiobook"
        badge: { kind: "text" }, // a short label on the cover, e.g. "New"
        series: { kind: "reference", to: "category" }, // the book's chapters, if they're posts here
        order: { kind: "number", int: true }, // shelf order, lowest first
      },
    },
  },
};
```

The types are plain objects, so the config works in any site folder, including the one the Claude desktop app makes.

Fields you leave out are simply not shown. A book whose `series` is set links its shelf tile to that category's posts, shows the chapter count, and is left out of the home page's topics so it isn't listed twice.
