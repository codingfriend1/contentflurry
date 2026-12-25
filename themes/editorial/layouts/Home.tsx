import { type LayoutProps, plainText, Video } from "@contentflurry/theme-sdk";
import { CardGrid, listStep, Meta } from "../components/Card.tsx";
import {
  along,
  categoryCounts,
  mainCategory,
  pictureOf,
  postsInOrder,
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

export async function Home({ doc: _, ...page }: LayoutProps) {
  const { content, branding, options } = page;
  const find = postsInOrder(page);
  const counts = await categoryCounts(page);
  const [lead] = await find({ limit: 1, with: along });
  if (!lead) {
    return (
      <section class="wrap empty">
        <h1>{branding.title ?? "Welcome"}</h1>
        <p>No posts yet.</p>
      </section>
    );
  }
  const video = videoOf(lead);
  const fallback = await content.media.get(
    typeof options.fallbackImage === "string" ? options.fallbackImage : null,
  );
  const picture = video ? null : (pictureOf(lead) ?? fallback);
  const latestTitle =
    typeof options.latestTitle === "string" && options.latestTitle.trim()
      ? options.latestTitle
      : "Latest articles";
  const category = mainCategory(lead, counts);
  // Topics: categories that hold some but not all posts (a catch-all category says nothing).
  const topics = (await content.categories.find({ limit: 100 }))
    .filter((c) => (counts.get(c.id) ?? 0) > 0 && (counts.get(c.id) ?? 0) < counts.total)
    .sort((a, b) =>
      options.topicsOrder === "name"
        ? a.name.localeCompare(b.name)
        : (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0),
    );
  return (
    <>
      <section class="wrap lead">
        {video || picture ? (
          <div class="lead-media">
            {video ? <Video url={video} title={lead.title} /> : null}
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
          {category ? <p class="eyebrow">{category.name}</p> : null}
          <h1 class="lead-title">
            <a href={lead.url ?? "#"}>{lead.title}</a>
          </h1>
          <p class="lead-excerpt">{lead.excerpt || plainText(lead.body, 220)}</p>
          <Meta post={lead} />
        </div>
      </section>
      {topics.length && options.showTopics !== false ? (
        <section class="wrap section" aria-labelledby="topics">
          <h2 class="section-title" id="topics">
            Topics
          </h2>
          <ul class="topics">
            {topics.map((t) => (
              <li key={t.id}>
                <a class="topic" href={t.url ?? "#"}>
                  <span class="topic-name">{t.name}</span>
                  <span class="count">
                    {counts.get(t.id) === 1 ? "1 article" : `${counts.get(t.id)} articles`}
                  </span>
                  {t.description ? (
                    <span class="topic-text">{withoutLinks(t.description)}</span>
                  ) : null}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {counts.total > 1 ? (
        <section class="wrap section" aria-labelledby="latest">
          <h2 class="section-title" id="latest">
            {latestTitle}
          </h2>
          <CardGrid
            find={async (how) => (await find({ ...how, limit: how.limit + 1 })).slice(1)}
            counts={counts}
            step={listStep(page)}
          />
        </section>
      ) : null}
    </>
  );
}
