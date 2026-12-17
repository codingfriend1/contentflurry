import { type DocData, formatDate, plainText, type RenderContext } from "@contentflurry/theme-sdk";

function PostCard({ ctx, post }: { ctx: RenderContext; post: DocData }) {
  const excerpt = post.data.excerpt ? String(post.data.excerpt) : plainText(post.data.body, 220);
  const cover =
    ctx.options.showPictures !== false && post.data.cover ? ctx.media(post.data.cover) : null;
  return (
    <article class="card">
      {post.data.publishedAt ? (
        <time datetime={String(post.data.publishedAt)}>{formatDate(post.data.publishedAt)}</time>
      ) : null}
      <div class="card-words">
        <h2>
          <a href={post.url ?? "#"}>{String(post.data.title ?? post.data.name)}</a>
        </h2>
        {excerpt ? <p class="summary">{excerpt}</p> : null}
      </div>
      {/* The title says what it is, so the picture needs no words of its own. */}
      {cover ? (
        <img
          src={cover.url}
          alt=""
          srcset={cover.srcset || undefined}
          sizes={cover.srcset ? "7rem" : undefined}
          loading="lazy"
        />
      ) : null}
    </article>
  );
}

/** Posts past the first few wait behind "Show more", which needs no script. */
export function PostList({ ctx, posts }: { ctx: RenderContext; posts: DocData[] }) {
  const step = typeof ctx.options.perPage === "number" ? ctx.options.perPage : 10;
  const rest = posts.slice(step);
  return (
    <>
      {posts.slice(0, step).map((p) => (
        <PostCard key={p.id} ctx={ctx} post={p} />
      ))}
      {rest.length ? (
        <details class="more">
          <summary class="button">Show more</summary>
          <PostList ctx={ctx} posts={rest} />
        </details>
      ) : null}
    </>
  );
}
