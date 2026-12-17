import { type LayoutProps, plainText, Video } from "@contentflurry/theme-sdk";
import { CardGrid, listStep, Meta } from "../components/Card.tsx";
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
  const [lead] = posts;
  if (!lead) {
    return (
      <section class="wrap empty">
        <h1>{String(ctx.site.title ?? "Welcome")}</h1>
        <p>No posts yet.</p>
      </section>
    );
  }
  const video = videoOf(lead);
  const fallback =
    typeof ctx.options.fallbackImage === "string" && ctx.options.fallbackImage
      ? ctx.media(ctx.options.fallbackImage)
      : null;
  const picture = video ? null : (pictureOf(ctx, lead) ?? fallback);
  const latestTitle =
    typeof ctx.options.latestTitle === "string" && ctx.options.latestTitle.trim()
      ? ctx.options.latestTitle
      : "Latest articles";
  const category = mainCategory(ctx, lead, counts);
  // Topics: categories that hold some but not all posts (a catch-all category says nothing).
  const topics = ctx
    .query("category", { limit: 100 })
    .filter((c) => (counts.get(c.id) ?? 0) > 0 && (counts.get(c.id) ?? 0) < posts.length)
    .sort((a, b) =>
      ctx.options.topicsOrder === "name"
        ? String(a.data.name).localeCompare(String(b.data.name))
        : (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0),
    );
  return (
    <>
      <section class="wrap lead">
        {video || picture ? (
          <div class="lead-media">
            {video ? <Video url={video} title={String(lead.data.title)} /> : null}
            {picture ? (
              <img
                src={picture.url}
                alt={picture.alt}
                srcset={picture.srcset || undefined}
                sizes={picture.srcset ? "(max-width: 51rem) 100vw, 42rem" : undefined}
                fetchpriority="high"
              />
            ) : null}
          </div>
        ) : null}
        <div class="lead-text">
          {category ? <p class="eyebrow">{String(category.data.name)}</p> : null}
          <h1 class="lead-title">
            <a href={lead.url ?? "#"}>{String(lead.data.title)}</a>
          </h1>
          <p class="lead-excerpt">
            {lead.data.excerpt ? String(lead.data.excerpt) : plainText(lead.data.body, 220)}
          </p>
          <Meta post={lead} />
        </div>
      </section>
      {topics.length && ctx.options.showTopics !== false ? (
        <section class="wrap section" aria-labelledby="topics">
          <h2 class="section-title" id="topics">
            Topics
          </h2>
          <ul class="topics">
            {topics.map((t) => (
              <li key={t.id}>
                <a class="topic" href={t.url ?? "#"}>
                  <span class="topic-name">{String(t.data.name)}</span>
                  <span class="count">
                    {counts.get(t.id) === 1 ? "1 article" : `${counts.get(t.id)} articles`}
                  </span>
                  {t.data.description ? (
                    <span class="topic-text">{withoutLinks(String(t.data.description))}</span>
                  ) : null}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {posts.length > 1 ? (
        <section class="wrap section" aria-labelledby="latest">
          <h2 class="section-title" id="latest">
            {latestTitle}
          </h2>
          <CardGrid
            ctx={ctx}
            posts={(limit) => latestPosts(ctx, limit + 1).slice(1)}
            counts={counts}
            step={listStep(ctx)}
          />
        </section>
      ) : null}
    </>
  );
}
