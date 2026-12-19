import { type Doc, definePlugin, el, f } from "@contentflurry/plugin-sdk";

// Shows posts about the same things under a post. It's an example of a plugin that adds something to
// pages: it reads what's published, stores nothing, and the theme decides how it looks.

/** The ids of a post's tags and categories. */
const topics = ({ tags, categories }: Doc): string[] => [...(tags ?? []), ...(categories ?? [])];

export default definePlugin({
  name: "related-posts",
  version: "1.2.1",
  description: "Shows a few posts about the same things under each post.",
  permissions: ["content:read:posts"],
  settings: {
    heading: f.text({ label: "Heading", default: "You might also like", required: true }),
    count: f.number({ label: "How many posts", default: 3, min: 1, max: 6 }),
    pictures: f.boolean({ label: "Show their cover pictures", default: true }),
    summaries: f.boolean({ label: "Show their summaries", default: true }),
  },
  // It needs a post to compare with, and takes the place of the theme's own list, if it has one.
  fragments: {
    "article.end": {
      run: "related",
      places: ["article.start", "article.end", "content"],
      instead: true,
    },
  },
  handlers: {
    related: async ({ doc, content, options }) => {
      if (doc?.type !== "posts") return "";
      const posts = await content.posts.find({
        sort: { publishedAt: -1 },
        limit: 200,
        fields: { title: true, excerpt: true, cover: true, tags: true, categories: true },
      });

      // Sharing a rare tag says more than sharing one that most posts have.
      const used = new Map<string, number>();
      for (const id of posts.flatMap(topics)) used.set(id, (used.get(id) ?? 0) + 1);
      const own = new Set(topics(doc));
      const closeness = (post: Doc) =>
        topics(post)
          .filter((id) => own.has(id))
          .reduce((sum, id) => sum + Math.log(1 + posts.length / (used.get(id) ?? 1)), 0);

      // Sorting keeps the order of equals, so the newest come first.
      const closest = posts
        .filter((post) => post.id !== doc.id && post.url)
        .map((post) => ({ post, score: closeness(post) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, options.count);
      // With nothing to show, the theme shows what it would without this plugin.
      if (!closest.length) return "";

      return el(
        "section",
        { class: "cf-related", "aria-labelledby": "cf-related-title" },
        el(
          "div",
          { class: "cf-related-inner" },
          el("h2", { id: "cf-related-title" }, options.heading),
          el(
            "ul",
            null,
            ...closest.map(({ post: { url, title, cover, excerpt } }) =>
              el(
                "li",
                null,
                // The title says what it is, so the picture is only decoration.
                options.pictures && el("img", { media: String(cover ?? ""), alt: "" }),
                el("h3", null, el("a", { href: String(url) }, String(title))),
                options.summaries && Boolean(excerpt) && el("p", null, String(excerpt)),
              ),
            ),
          ),
        ),
      );
    },
  },
});
