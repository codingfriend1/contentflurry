import { Comments, headings, type LayoutProps, RichText, Slot } from "@contentflurry/theme-sdk";
import { CardGrid, Meta } from "../components/Card.tsx";
import { categoryCounts, mainCategory } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

export async function Article({ doc, ...page }: LayoutProps) {
  if (!doc) return NotFound();
  const counts = await categoryCounts(page);
  const categories = await doc.related("categories");
  const category = mainCategory({ ...doc, categories }, counts);
  const cover = page.media.get(doc.cover);
  const toc = headings(doc.body);
  const related = category
    ? await page.content.posts.find({
        query: { categories: category.id, id: { $ne: doc.id } },
        sort: { publishedAt: -1 },
        limit: 3,
        with: { categories: true },
      })
    : [];
  const topics = [...categories, ...(await doc.related("tags"))];
  const by = (await doc.authors()).map((a) => a.name).join(", ");
  return (
    <article class="article">
      <header class="wrap narrow article-head">
        {category ? (
          <p class="eyebrow">
            <a href={category.url ?? "#"}>{category.name}</a>
          </p>
        ) : null}
        <h1 class="article-title">{doc.title}</h1>
        <Meta post={doc} by={by} />
      </header>
      {cover ? (
        <figure class="wrap article-cover">
          <img
            src={cover.url}
            alt={cover.alt}
            srcset={cover.srcset || undefined}
            sizes={cover.srcset ? "(max-width: 70rem) 100vw, 70rem" : undefined}
            width={cover.width ?? undefined}
            height={cover.height ?? undefined}
          />
        </figure>
      ) : null}
      {toc.length >= 3 ? (
        <details class="wrap narrow toc">
          <summary>In this article</summary>
          <ol>
            {toc.map((h) => (
              <li key={h.id} class={`toc-${h.level}`}>
                <a href={`#${h.id}`}>{h.text}</a>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <Slot name="article.start" />
      <div class="wrap narrow article-body">
        <RichText value={doc.body} />
      </div>
      {topics.length ? (
        <footer class="wrap narrow article-foot">
          {topics.map((t) => (
            <a key={t.id} class="chip" href={t.url ?? "#"}>
              {t.name}
            </a>
          ))}
        </footer>
      ) : null}
      {/* The Related posts plugin takes the place of this list; others show after it. */}
      <Slot name="article.end">
        {related.length ? (
          <section class="wrap section" aria-labelledby="more-in">
            <h2 class="section-title" id="more-in">
              More in {category?.name}
            </h2>
            <CardGrid find={async () => related} counts={counts} step={3} media={page.media} />
          </section>
        ) : null}
      </Slot>
      <div class="wrap narrow">
        <Comments doc={doc} />
      </div>
    </article>
  );
}
