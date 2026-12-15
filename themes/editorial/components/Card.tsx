import {
  type DocData,
  formatDate,
  plainText,
  type RenderContext,
  readingTime,
} from "@contentflurry/theme-sdk";
import { type Counts, mainCategory, pictureOf } from "./data.ts";

export function Meta({ post }: { post: DocData }) {
  return (
    <p class="meta">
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

export function Card({ ctx, post, counts }: { ctx: RenderContext; post: DocData; counts: Counts }) {
  const picture = pictureOf(ctx, post);
  const category = mainCategory(ctx, post, counts);
  const excerpt = post.data.excerpt ? String(post.data.excerpt) : plainText(post.data.body, 160);
  return (
    <article class="card">
      {picture ? (
        <div class="card-media">
          <img
            src={picture.url}
            alt={picture.alt}
            loading="lazy"
            srcset={picture.srcset || undefined}
            sizes={picture.srcset ? "(max-width: 40rem) 100vw, 24rem" : undefined}
          />
        </div>
      ) : null}
      <div class="card-body">
        {category ? <p class="eyebrow">{String(category.data.name)}</p> : null}
        <h3 class="card-title">
          <a href={post.url ?? "#"}>{String(post.data.title)}</a>
        </h3>
        {excerpt ? <p class="card-excerpt">{excerpt}</p> : null}
        <Meta post={post} />
      </div>
    </article>
  );
}

export function CardGrid({
  ctx,
  posts,
  counts,
}: {
  ctx: RenderContext;
  posts: DocData[];
  counts: Counts;
}) {
  return (
    <div class="card-grid">
      {posts.map((p) => (
        <Card key={p.id} ctx={ctx} post={p} counts={counts} />
      ))}
    </div>
  );
}
