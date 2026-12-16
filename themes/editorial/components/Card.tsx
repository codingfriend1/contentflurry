import {
  type DocData,
  formatDate,
  plainText,
  type RenderContext,
  readingTime,
} from "@contentflurry/theme-sdk";
import { type Counts, mainCategory, pictureOf } from "./data.ts";

export function Meta({ post, by }: { post: DocData; by?: string | undefined }) {
  return (
    <p class="meta">
      {by ? <span class="byline">By {by} · </span> : null}
      {post.data.publishedAt ? (
        <time datetime={String(post.data.publishedAt)}>{formatDate(post.data.publishedAt)}</time>
      ) : null}
      <span class="reading-time">
        {post.data.publishedAt ? " · " : null}
        {readingTime(post.data.body)} min read
      </span>
    </p>
  );
}

/** One post in a list. Without a picture it leads with bigger words, so no space is left empty. */
export function Card({ ctx, post, counts }: { ctx: RenderContext; post: DocData; counts: Counts }) {
  const picture = pictureOf(ctx, post);
  const category = mainCategory(ctx, post, counts);
  const excerpt = post.data.excerpt
    ? String(post.data.excerpt)
    : plainText(post.data.body, picture ? 160 : 260);
  return (
    <article class={picture ? "card" : "card card-words"}>
      {picture ? (
        <div class="card-media">
          <img
            src={picture.url}
            alt=""
            loading="lazy"
            srcset={picture.srcset || undefined}
            sizes={picture.srcset ? "(max-width: 40rem) 100vw, 24rem" : undefined}
          />
        </div>
      ) : null}
      {category ? <p class="eyebrow">{String(category.data.name)}</p> : null}
      <h3 class="card-title">
        <a href={post.url ?? "#"}>{String(post.data.title)}</a>
      </h3>
      {excerpt ? <p class="card-excerpt">{excerpt}</p> : null}
      <Meta post={post} />
    </article>
  );
}

/**
 * Posts in rows of three. Those past `step` wait behind "Show more articles", which is a
 * <details>: it needs no script, works in an exported site, and its pictures load only once opened.
 */
export function CardGrid({
  ctx,
  posts,
  counts,
  step = posts.length,
}: {
  ctx: RenderContext;
  posts: DocData[];
  counts: Counts;
  step?: number;
}) {
  const rest = posts.slice(step);
  return (
    <>
      <div class="card-grid">
        {posts.slice(0, step).map((p) => (
          <Card key={p.id} ctx={ctx} post={p} counts={counts} />
        ))}
      </div>
      {rest.length ? (
        <details class="more">
          <summary class="button">Show more articles</summary>
          <CardGrid ctx={ctx} posts={rest} counts={counts} step={step} />
        </details>
      ) : null}
    </>
  );
}

/** How many articles to list before "Show more articles". */
export const listStep = (ctx: RenderContext) =>
  typeof ctx.options.latestCount === "number" ? ctx.options.latestCount : 9;
