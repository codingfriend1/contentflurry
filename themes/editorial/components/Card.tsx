import { type Doc, formatDate, plainText, readingTime, ShowMore } from "@contentflurry/theme-sdk";
import { type Counts, type Find, mainCategory, type Page, pictureOf } from "./data.ts";

export function Meta({ post, by }: { post: Doc; by?: string }) {
  return (
    <p class="meta">
      {by ? <span class="byline">By {by} · </span> : null}
      {post.publishedAt ? (
        <time datetime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
      ) : null}
      <span class="reading-time">
        {post.publishedAt ? " · " : null}
        {readingTime(post.body)} min read
      </span>
    </p>
  );
}

/** One level under the heading above the cards, so people who move by headings miss nothing. */
type CardTitle = "h2" | "h3";

/** One post in a list. Without a picture it leads with bigger words, so no space is left empty. */
export function Card({
  post,
  counts,
  id,
  media,
  title: Title = "h3",
}: {
  post: Doc;
  media: Page["media"];
  counts: Counts;
  id?: string;
  title?: CardTitle | undefined;
}) {
  const picture = pictureOf(media, post);
  const category = mainCategory(post, counts);
  const excerpt = post.excerpt || plainText(post.body, picture ? 160 : 260);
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
      {category ? <p class="eyebrow">{category.name}</p> : null}
      <Title class="card-title">
        <a href={post.url ?? "#"}>{post.title ?? post.name}</a>
      </Title>
      {excerpt ? <p class="card-excerpt">{excerpt}</p> : null}
      <Meta post={post} />
    </article>
  );
}

/** Posts in rows of three. Those past `step` wait behind "Show more". */
export function CardGrid({
  find,
  counts,
  step,
  media,
  title,
}: {
  find: Find;
  counts: Counts;
  media: Page["media"];
  step: number;
  title?: CardTitle;
}) {
  return (
    <ShowMore
      name="articles"
      step={step}
      class="card-grid"
      items={(limit) => find({ limit, with: { categories: true } })}
    >
      {(post, id) => (
        <Card key={post.id} id={id} post={post} media={media} counts={counts} title={title} />
      )}
    </ShowMore>
  );
}

/** How many articles to list before "Show more". */
export const listStep = ({ options }: Page) =>
  typeof options.latestCount === "number" ? options.latestCount : 9;
