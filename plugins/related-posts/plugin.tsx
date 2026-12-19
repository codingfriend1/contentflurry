import { type Doc, definePlugin, f, Picture } from "@contentflurry/plugin-sdk";

// Shows posts about the same things under a post. It's an example of a plugin that adds something to
// pages: it reads what's published, stores nothing, and the theme decides how it looks.

/** The ids of a post's tags and categories. */
const topics = ({ tags, categories }: Doc): string[] => [...(tags ?? []), ...(categories ?? [])];

export default definePlugin({
  name: "related-posts",
  version: "1.2.2",
  description: "Shows a few posts about the same things under each post.",
  permissions: ["content:read:posts"],
  settings: {
    heading: f.text({ label: "Heading", default: "You might also like", required: true }),
    count: f.number({ label: "How many posts", default: 3, min: 1, max: 6 }),
    pictures: f.boolean({ label: "Show their cover pictures", default: true }),
    summaries: f.boolean({ label: "Show their summaries", default: true }),
  },
  widgets: {
    related: {
      // It needs a post to compare with, and takes the place of the theme's own list, if it has one.
      areas: ["article.end", "article.start", "content"],
      instead: true,
      render: async ({ doc, content, options }) => {
        if (doc?.type !== "posts") return null;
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
        if (!closest.length) return null;

        return (
          <section class="cf-related" aria-labelledby="cf-related-title">
            <div class="cf-related-inner">
              <h2 id="cf-related-title">{options.heading}</h2>
              <ul>
                {closest.map(({ post: { id, url, title, cover, excerpt } }) => (
                  <li key={id}>
                    {/* The title says what it is, so the picture is only decoration. */}
                    {options.pictures && <Picture media={cover} alt="" />}
                    <h3>
                      <a href={url ?? ""}>{title}</a>
                    </h3>
                    {options.summaries && excerpt && <p>{excerpt}</p>}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        );
      },
    },
  },
});
