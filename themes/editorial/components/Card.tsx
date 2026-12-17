import {
  type DocData,
  formatDate,
  plainText,
  type RenderContext,
  readingTime,
  ShowMore,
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

/** One level under the heading above the cards, so people who move by headings miss nothing. */
type CardTitle = "h2" | "h3";

/** One post in a list. Without a picture it leads with bigger words, so no space is left empty. */
export function Card({
  ctx,
  post,
  counts,
  id,
  title: Title = "h3",
}: {
  ctx: RenderContext;
  post: DocData;
  counts: Counts;
  id?: string;
  title?: CardTitle | undefined;
}) {
  const picture = pictureOf(ctx, post);
  const category = mainCategory(ctx, post, counts);
  const excerpt = post.data.excerpt
    ? String(post.data.excerpt)
    : plainText(post.data.body, picture ? 160 : 260);
  return (
    <article class={picture ? "card" : "card card-words"} id={id}>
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
      <Title class="card-title">
        <a href={post.url ?? "#"}>{String(post.data.title ?? post.data.name)}</a>
      </Title>
      {excerpt ? <p class="card-excerpt">{excerpt}</p> : null}
      <Meta post={post} />
    </article>
  );
}

/** Posts in rows of three. Those past `step` wait behind "Show more". */
export function CardGrid({
  ctx,
  posts,
  counts,
  step,
  title,
}: {
  ctx: RenderContext;
  posts: DocData[] | ((limit: number) => DocData[]);
  counts: Counts;
  step: number;
  title?: CardTitle;
}) {
  return (
    <ShowMore ctx={ctx} name="articles" step={step} class="card-grid" items={posts}>
      {(post, id) => (
        <Card key={post.id} id={id} ctx={ctx} post={post} counts={counts} title={title} />
      )}
    </ShowMore>
  );
}

/** How many articles to list before "Show more". */
export const listStep = (ctx: RenderContext) =>
  typeof ctx.options.latestCount === "number" ? ctx.options.latestCount : 9;
