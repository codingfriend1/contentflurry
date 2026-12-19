import { Comments, headings, type LayoutProps, RichText, Slot } from "@contentflurry/theme-sdk";
import { CardGrid, Meta } from "../components/Card.tsx";
import { categoryCounts, mainCategory } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

export function Article({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const counts = categoryCounts(ctx);
  const category = mainCategory(ctx, doc, counts);
  const cover = doc.data.cover ? ctx.media(doc.data.cover) : null;
  const toc = headings(doc.data.body);
  const related = category
    ? ctx
        .query("posts", {
          where: { categories: category.id },
          orderBy: ["publishedAt", "desc"],
          limit: 4,
        })
        .filter((p) => p.id !== doc.id)
        .slice(0, 3)
    : [];
  const topics = [...ctx.linked(doc, "categories"), ...ctx.linked(doc, "tags")];
  return (
    <article class="article">
      <header class="wrap narrow article-head">
        {category ? (
          <p class="eyebrow">
            <a href={category.url ?? "#"}>{String(category.data.name)}</a>
          </p>
        ) : null}
        <h1 class="article-title">{String(doc.data.title)}</h1>
        <Meta post={doc} by={ctx.author(doc.id)?.name} />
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
        <RichText value={doc.data.body} />
      </div>
      {topics.length ? (
        <footer class="wrap narrow article-foot">
          {topics.map((t) => (
            <a key={t.id} class="chip" href={t.url ?? "#"}>
              {String(t.data.name)}
            </a>
          ))}
        </footer>
      ) : null}
      {/* The Related posts plugin takes the place of this list; others show after it. */}
      <Slot name="article.end">
        {related.length ? (
          <section class="wrap section" aria-labelledby="more-in">
            <h2 class="section-title" id="more-in">
              More in {String(category?.data.name)}
            </h2>
            <CardGrid ctx={ctx} posts={related} counts={counts} step={3} />
          </section>
        ) : null}
      </Slot>
      <div class="wrap narrow">
        <Comments ctx={ctx} doc={doc} />
      </div>
    </article>
  );
}
