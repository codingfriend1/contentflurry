import {
  type DocData,
  formatDate,
  plainText,
  type RenderContext,
  ShowMore,
} from "@contentflurry/theme-sdk";

function PostCard({ ctx, post, id }: { ctx: RenderContext; post: DocData; id: string }) {
  const excerpt = post.data.excerpt ? String(post.data.excerpt) : plainText(post.data.body, 220);
  const cover =
    ctx.options.showPictures !== false && post.data.cover ? ctx.media(post.data.cover) : null;
  return (
    <article class="card" id={id}>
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

/** Posts past the first few wait behind "Show more". */
export function PostList({
  ctx,
  posts,
}: {
  ctx: RenderContext;
  posts: DocData[] | ((limit: number) => DocData[]);
}) {
  const step = typeof ctx.options.perPage === "number" ? ctx.options.perPage : 10;
  return (
    <ShowMore ctx={ctx} name="posts" step={step} items={posts}>
      {(post, id) => <PostCard key={post.id} id={id} ctx={ctx} post={post} />}
    </ShowMore>
  );
}
