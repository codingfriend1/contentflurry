import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { NotFound } from "./Page.tsx";

const months =
  "January February March April May June July August September October November December".split(
    " ",
  );
/** Such as "December 21, 2026". The sandbox has no dates in words of its own. */
const day = (at: unknown) => {
  const d = new Date(String(at));
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
};

/** Every piece of news, newest first, at /news. */
export async function News({ content }: LayoutProps) {
  const posts = await content.posts.find({
    sort: { publishedAt: -1 },
    limit: 100,
    fields: { title: true, excerpt: true, publishedAt: true },
  });
  return (
    <div class="wrap narrow news">
      <h1>News</h1>
      <p class="lede">
        New versions and what's next. Follow along in the <a href="/feed.xml">feed</a>.
      </p>
      <ul>
        {posts.map((post) => (
          <li key={post.id}>
            <time datetime={String(post.publishedAt)}>{day(post.publishedAt)}</time>
            <h2>
              <a href={post.url}>{post.title}</a>
            </h2>
            <p>{post.excerpt}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One piece of news. */
export function NewsPost({ doc }: LayoutProps) {
  if (!doc) return NotFound();
  return (
    <article class="wrap narrow">
      <p class="when">
        <a href="/news">News</a> ·{" "}
        <time datetime={String(doc.publishedAt)}>{day(doc.publishedAt)}</time>
      </p>
      <h1>{doc.title}</h1>
      <div class="prose">
        <RichText value={doc.body} />
      </div>
    </article>
  );
}
