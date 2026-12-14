import { type LayoutProps, plainText, Video } from "@contentflurry/theme-sdk";
import { BookShelf, books } from "../components/Books.tsx";
import { CardGrid, Meta } from "../components/Card.tsx";
import {
  categoryCounts,
  latestPosts,
  mainCategory,
  pictureOf,
  textParts,
  videoOf,
} from "../components/data.ts";

// The tile is one link, so addresses in its text can't be links too; the category page has them.
const withoutLinks = (text: string) =>
  textParts(text)
    .filter((part) => !part.url)
    .map((part) => part.text)
    .join("")
    .replace(/[\s:]+$/, "");

export function Home({ ctx }: LayoutProps) {
  const posts = latestPosts(ctx);
  const counts = categoryCounts(posts);
  const [lead, ...rest] = posts;
  if (!lead) {
    return (
      <section class="wrap empty">
        <h1>{String(ctx.site.title ?? "Welcome")}</h1>
        <p>No posts yet.</p>
      </section>
    );
  }
  const video = videoOf(lead);
  const picture = video ? null : pictureOf(ctx, lead);
  const category = mainCategory(ctx, lead, counts);
  const shelf = books(ctx);
  const bookSeries = new Set(shelf.map((b) => b.data.series));
  // Topics: categories that hold some but not all posts (a catch-all category says nothing),
  // leaving out ones that are a book's chapters, which the shelf already shows.
  const topics = ctx
    .query("category", { limit: 100 })
    .filter((c) => (counts.get(c.id) ?? 0) > 0 && (counts.get(c.id) ?? 0) < posts.length)
    .filter((c) => !bookSeries.has(c.id))
    .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
  return (
    <>
      <section class="lead">
        <div class="wrap lead-inner">
          <div class="lead-text">
            {category ? <p class="pill">{String(category.data.name)}</p> : null}
            <h1 class="lead-title">
              <a href={lead.url ?? "#"}>{String(lead.data.title)}</a>
            </h1>
            <p class="lead-excerpt">
              {lead.data.excerpt ? String(lead.data.excerpt) : plainText(lead.data.body, 220)}
            </p>
            <Meta post={lead} />
            <p>
              <a class="button" href={lead.url ?? "#"}>
                Read the article →
              </a>
            </p>
          </div>
          <div class="lead-media">
            {video ? <Video url={video} title={String(lead.data.title)} /> : null}
            {picture ? <img src={picture.url} alt={picture.alt} /> : null}
          </div>
        </div>
      </section>
      {topics.length ? (
        <section class="section">
          <div class="wrap">
            <h2 class="section-title">Topics</h2>
            <div class="topic-grid">
              {topics.map((t) => (
                <a key={t.id} class="topic" href={t.url ?? "#"}>
                  <span class="topic-head">
                    <span class="topic-name">{String(t.data.name)}</span>
                    <span class="count">{counts.get(t.id)} articles</span>
                  </span>
                  {t.data.description ? (
                    <span class="topic-text">{withoutLinks(String(t.data.description))}</span>
                  ) : null}
                </a>
              ))}
            </div>
          </div>
        </section>
      ) : null}
      {shelf.length ? (
        <section class="section">
          <div class="wrap">
            <h2 class="section-title">Books</h2>
            <BookShelf ctx={ctx} list={shelf} counts={counts} />
          </div>
        </section>
      ) : null}
      <section class="section section-tint">
        <div class="wrap">
          <h2 class="section-title">Latest articles</h2>
          <CardGrid ctx={ctx} posts={rest.slice(0, 9)} counts={counts} />
        </div>
      </section>
    </>
  );
}
