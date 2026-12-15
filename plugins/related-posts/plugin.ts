import {
  definePlugin,
  el,
  type FragmentRequest,
  type PluginDoc,
  setting,
} from "@contentflurry/plugin-sdk";

// Shows posts about the same things under a post. It's an example of a plugin that adds something to
// pages: it reads what's published, stores nothing, and the theme decides how it looks.

/** The ids of a post's tags and categories. */
const topics = ({ data }: PluginDoc): string[] =>
  [data.tags, data.categories].flatMap((ids) => (Array.isArray(ids) ? (ids as string[]) : []));

export default definePlugin({
  name: "related-posts",
  version: "1.2.0",
  description: "Shows a few posts about the same things under each post.",
  permissions: ["content:read:post"],
  settings: {
    heading: setting.text({ label: "Heading", default: "You might also like", required: true }),
    count: setting.number({ label: "How many posts", default: 3, min: 1, max: 6 }),
    pictures: setting.boolean({ label: "Show their cover pictures", default: true }),
    summaries: setting.boolean({ label: "Show their summaries", default: true }),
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
    related: ({ page }: FragmentRequest, { get, query, settings }) => {
      const here = page?.type === "post" ? get(page.id) : null;
      if (!here) return "";
      const posts = query("post", {
        orderBy: ["publishedAt", "desc"],
        limit: 200,
        fields: ["title", "excerpt", "cover", "tags", "categories"],
      });

      // Sharing a rare tag says more than sharing one that most posts have.
      const used = new Map<string, number>();
      for (const id of posts.flatMap(topics)) used.set(id, (used.get(id) ?? 0) + 1);
      const own = new Set(topics(here));
      const closeness = (post: PluginDoc) =>
        topics(post)
          .filter((id) => own.has(id))
          .reduce((sum, id) => sum + Math.log(1 + posts.length / (used.get(id) ?? 1)), 0);

      // Sorting keeps the order of equals, so the newest come first.
      const closest = posts
        .filter((post) => post.id !== here.id && post.url)
        .map((post) => ({ post, score: closeness(post) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, settings.count);
      // With nothing to show, the theme shows what it would without this plugin.
      if (!closest.length) return "";

      return el(
        "section",
        { class: "cf-related", "aria-labelledby": "cf-related-title" },
        el(
          "div",
          { class: "cf-related-inner" },
          el("h2", { id: "cf-related-title" }, settings.heading),
          el(
            "ul",
            null,
            ...closest.map(({ post: { url, data } }) =>
              el(
                "li",
                null,
                // The title says what it is, so the picture is only decoration.
                settings.pictures && el("img", { media: String(data.cover ?? ""), alt: "" }),
                el("h3", null, el("a", { href: String(url) }, String(data.title))),
                settings.summaries && Boolean(data.excerpt) && el("p", null, String(data.excerpt)),
              ),
            ),
          ),
        ),
      );
    },
  },
});
