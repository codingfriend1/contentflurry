import { headings, type LayoutProps, RichText, Slot } from "@contentflurry/theme-sdk";
import { CardGrid, Meta } from "../components/Card.tsx";
import { categoriesOf, categoryCounts, latestPosts, mainCategory } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

export function Article({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const posts = latestPosts(ctx);
  const counts = categoryCounts(posts);
  const category = mainCategory(ctx, doc, counts);
  const cover = doc.data.cover ? ctx.media(doc.data.cover) : null;
  const toc = headings(doc.data.body);
  const related = category
    ? posts
        .filter((p) => p.id !== doc.id && categoriesOf(ctx, p).some((c) => c.id === category.id))
        .slice(0, 3)
    : [];
  const tags = (Array.isArray(doc.data.tags) ? (doc.data.tags as string[]) : [])
    .map((id) => ctx.get(id))
    .filter((t) => t !== null);
  return (
    <article class="article">
      <header class="wrap narrow article-head">
        <nav class="crumbs" aria-label="Breadcrumb">
          <a href="/">Home</a>
          {category ? (
            <>
              {" / "}
              <a href={category.url ?? "#"}>{String(category.data.name)}</a>
            </>
          ) : null}
        </nav>
        {category ? <p class="eyebrow">{String(category.data.name)}</p> : null}
        <h1 class="article-title">{String(doc.data.title)}</h1>
        <Meta post={doc} />
      </header>
      {cover ? (
        <figure class="wrap narrow article-cover">
          <img
            src={cover.url}
            alt={cover.alt}
            srcset={cover.srcset || undefined}
            sizes={cover.srcset ? "(max-width: 48rem) 100vw, 48rem" : undefined}
            width={cover.width ?? undefined}
            height={cover.height ?? undefined}
          />
        </figure>
      ) : null}
      {toc.length >= 3 ? (
        <details class="wrap narrow toc" open>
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
      <div class="wrap narrow article-body">
        <RichText value={doc.data.body} />
      </div>
      {tags.length || categoriesOf(ctx, doc).length ? (
        <footer class="wrap narrow article-foot">
          {[...categoriesOf(ctx, doc), ...tags].map((t) => (
            <a key={t.id} class="chip" href={t.url ?? "#"}>
              {String(t.data.name)}
            </a>
          ))}
        </footer>
      ) : null}
      {/* A plugin can choose better ones; this is what shows without it. */}
      <Slot name="article.related">
        {related.length ? (
          <section class="section section-tint">
            <div class="wrap">
              <h2 class="section-title">More in {String(category?.data.name)}</h2>
              <CardGrid ctx={ctx} posts={related} counts={counts} />
            </div>
          </section>
        ) : null}
      </Slot>
    </article>
  );
}
