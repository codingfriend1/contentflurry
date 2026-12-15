import {
  formatDate,
  Highlight,
  type LayoutProps,
  type RenderContext,
  RichText,
  Slot,
} from "@contentflurry/theme-sdk";
import { PostCard } from "../components/PostCard.tsx";

export function Home({ ctx }: LayoutProps) {
  const posts = ctx.query("post", { orderBy: ["publishedAt", "desc"], limit: 20 });
  return (
    <section class="list">
      {posts.length ? posts.map((p) => <PostCard key={p.id} post={p} />) : <p>No posts yet.</p>}
    </section>
  );
}

export function Article({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const categories = Array.isArray(doc.data.categories) ? (doc.data.categories as string[]) : [];
  const cover = doc.data.cover ? ctx.media(doc.data.cover) : null;
  return (
    <article class="article">
      <h1>{String(doc.data.title)}</h1>
      {doc.data.publishedAt ? (
        <time datetime={String(doc.data.publishedAt)}>{formatDate(doc.data.publishedAt)}</time>
      ) : null}
      {cover ? (
        <img
          class="cover"
          src={cover.url}
          alt={cover.alt}
          width={cover.width ?? undefined}
          height={cover.height ?? undefined}
        />
      ) : null}
      <Slot name="article.start" />
      <RichText value={doc.data.body} />
      {categories.length ? (
        <p class="meta">
          Filed under{" "}
          {categories
            .map((id) => ctx.get(id))
            .filter((c) => c !== null)
            .map((c, i) => (
              <>
                {i ? ", " : ""}
                <a href={c.url ?? "#"}>{String(c.data.name)}</a>
              </>
            ))}
        </p>
      ) : null}
      <Slot name="article.end" />
    </article>
  );
}

export function Page({ doc, ctx }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  return (
    <article class="page">
      <h1>{String(doc.data.title)}</h1>
      <RichText value={doc.data.body} />
    </article>
  );
}

export function Category({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  // shortcut: filters on `many` references arrive with the `contains` operator; filter here until then.
  const posts = ctx
    .query("post", { orderBy: ["publishedAt", "desc"], limit: 200 })
    .filter(
      (p) => Array.isArray(p.data.categories) && (p.data.categories as string[]).includes(doc.id),
    );
  return (
    <section class="list">
      <h1>{String(doc.data.name)}</h1>
      {posts.map((p) => (
        <PostCard key={p.id} post={p} />
      ))}
    </section>
  );
}

export function NotFound(_: LayoutProps) {
  return (
    <section class="page">
      <h1>Page not found</h1>
      <p>
        Sorry, there's nothing here. <a href="/">Go to the home page</a>.
      </p>
    </section>
  );
}

export function Search({ ctx }: LayoutProps) {
  const search: NonNullable<RenderContext["search"]> = ctx.search ?? { query: "", results: [] };
  return (
    <section class="page">
      <h1>Search</h1>
      <search>
        <form method="get" action="/search">
          <input type="search" name="q" value={search.query} aria-label="Search" />
          <button type="submit">Search</button>
        </form>
      </search>
      {search.query && !search.results.length ? <p>Nothing found.</p> : null}
      {search.close && search.results.length ? (
        <p>No page has exactly “{search.query}”. These are the closest.</p>
      ) : null}
      <ol>
        {search.results.map((r, i) => (
          <li key={r.id} id={`result-${i + 1}`}>
            <a href={r.url ?? "/"}>{String(r.data.title ?? r.data.name ?? "")}</a>
            <p>
              <Highlight text={r.snippet} />
            </p>
          </li>
        ))}
      </ol>
      {search.more ? <a href={search.more}>Show more</a> : null}
    </section>
  );
}
