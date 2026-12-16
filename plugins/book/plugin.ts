import {
  definePlugin,
  el,
  type FragmentRequest,
  f,
  type PluginContext,
  type PluginDoc,
  setting,
  type,
} from "@contentflurry/plugin-sdk";

// Books made of chapters. It's an example of a plugin that brings its own kinds of content: each has
// a `route`, so books and chapters are written, reviewed and published like posts. The theme draws
// the pages, and this adds what makes them a book: the contents, and the way to the next chapter.

const byTitle = (a: PluginDoc, b: PluginDoc) =>
  String(a.data.title).toLowerCase() < String(b.data.title).toLowerCase() ? -1 : 1;

/** A book's published chapters, in order. Ones without a number come last, by title. */
const chaptersOf = (book: string, { query }: Pick<PluginContext, "query">): PluginDoc[] => {
  const place = ({ data }: PluginDoc) =>
    typeof data.number === "number" ? data.number : Number.MAX_VALUE;
  return query("book_chapter", {
    where: { book },
    limit: 500,
    fields: ["title", "number"],
  }).sort((a, b) => place(a) - place(b) || byTitle(a, b));
};

/** The book or chapter whose page it is. On any other page there's nothing to add. */
const bookPage = (page: FragmentRequest["page"], { get }: Pick<PluginContext, "get">) =>
  page?.type === "book" || page?.type === "book_chapter" ? get(page.id) : null;

const link = ({ url, data }: PluginDoc, attrs: Record<string, string> = {}) =>
  el("a", { ...attrs, href: String(url) }, String(data.title));

export default definePlugin({
  name: "book",
  version: "1.0.0",
  description: "Adds books: chapters in order, a contents list, and links from one to the next.",
  types: {
    book: type.collection({
      route: "/books/:slug",
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        author: f.text({ label: "Written by" }),
        excerpt: f.text({
          multiline: true,
          label: "Summary",
          help: "One or two sentences, shown in the list of books and in search results.",
        }),
        cover: f.media({ accept: ["image/*"] }),
        body: f.richText({ label: "Introduction", help: "Shown above the contents." }),
      },
    }),
    book_chapter: type.collection({
      route: "/chapters/:slug",
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        book: f.reference("book", { required: true, indexed: true }),
        number: f.number({
          label: "Place in the book",
          help: "Chapters are sorted by this number. To put one between 2 and 3, use 2.5.",
        }),
        body: f.richText(),
      },
    }),
  },
  settings: {
    contents: setting.text({
      label: "Heading above the chapters",
      default: "Contents",
      required: true,
    }),
    books: setting.text({
      label: "Heading above the list of books",
      help: "The list shows where you add Book to the text of a page.",
    }),
  },
  fragments: {
    "article.start": { run: "about", label: "Which book this is", places: ["article.start"] },
    "article.end": {
      run: "contents",
      label: "Contents and next chapter",
      places: ["article.start", "article.end", "content"],
    },
  },
  handlers: {
    /** Under the title: who wrote a book, or which book a chapter is in. */
    about: ({ page }: FragmentRequest, ctx) => {
      const here = bookPage(page, ctx);
      if (here?.type === "book")
        return here.data.author
          ? el("p", { class: "cf-book-about" }, `By ${String(here.data.author)}`)
          : "";
      const book = here?.type === "book_chapter" ? ctx.get(String(here.data.book)) : null;
      if (!here || !book) return "";
      const chapters = chaptersOf(book.id, ctx);
      const at = chapters.findIndex(({ id }) => id === here.id) + 1;
      return el(
        "p",
        { class: "cf-book-about" },
        `Chapter ${at} of ${chapters.length} in `,
        link(book),
      );
    },

    /** After a book: its chapters. After a chapter: the ones beside it. In a page's text: all books. */
    contents: ({ slot, page }: FragmentRequest, ctx) => {
      if (slot === "content") {
        const books = ctx
          .query("book", {
            limit: 200,
            fields: ["title", "excerpt", "cover"],
          })
          .sort(byTitle);
        return books.length
          ? el(
              "section",
              { class: "cf-books" },
              ctx.settings.books && el("h2", null, ctx.settings.books),
              el(
                "ul",
                null,
                ...books.map((book) =>
                  el(
                    "li",
                    null,
                    // The title says what it is, so the cover is only decoration.
                    el("img", { media: String(book.data.cover ?? ""), alt: "" }),
                    el("h3", null, link(book)),
                    Boolean(book.data.excerpt) && el("p", null, String(book.data.excerpt)),
                  ),
                ),
              ),
            )
          : "";
      }
      const here = bookPage(page, ctx);
      if (here?.type === "book") {
        const chapters = chaptersOf(here.id, ctx);
        return chapters.length
          ? el(
              "section",
              { class: "cf-book", "aria-labelledby": "cf-book-title" },
              el("h2", { id: "cf-book-title" }, ctx.settings.contents),
              el("ol", null, ...chapters.map((chapter) => el("li", null, link(chapter)))),
            )
          : "";
      }
      const book = here?.type === "book_chapter" ? ctx.get(String(here.data.book)) : null;
      if (!here || !book) return "";
      const chapters = chaptersOf(book.id, ctx);
      const at = chapters.findIndex(({ id }) => id === here.id);
      const before = chapters[at - 1];
      const next = chapters[at + 1];
      const way = (words: string, to: PluginDoc, rel: string) =>
        el("li", { class: `cf-book-${rel}` }, el("span", null, words), link(to, { rel }));
      return el(
        "section",
        { class: "cf-book", role: "navigation", "aria-label": "Chapters" },
        el(
          "ul",
          null,
          before && way("Previous chapter", before, "prev"),
          next ? way("Next chapter", next, "next") : way("Back to the book", book, "up"),
        ),
      );
    },
  },
});
