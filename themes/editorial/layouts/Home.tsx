import { type LayoutProps, plainText, Video } from "@contentflurry/theme-sdk";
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
  const fallback =
    typeof ctx.options.fallbackImage === "string" && ctx.options.fallbackImage
      ? ctx.media(ctx.options.fallbackImage)
      : null;
  const picture = video
    ? null
    : (pictureOf(ctx, lead) ??
      (fallback ? { url: fallback.url, alt: String(fallback.alt ?? "") } : null));
  const latestCount = typeof ctx.options.latestCount === "number" ? ctx.options.latestCount : 9;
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
      {topics.length && ctx.options.showTopics !== false ? (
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
      <section class="section section-tint">
        <div class="wrap">
          <h2 class="section-title">{latestTitle}</h2>
          <CardGrid ctx={ctx} posts={rest.slice(0, latestCount)} counts={counts} />
        </div>
      </section>
    </>
  );
}
