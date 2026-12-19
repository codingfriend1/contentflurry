import {
  Comments,
  formatDate,
  Highlight,
  type LayoutProps,
  type QueryOptions,
  type RenderContext,
  RichText,
  readingTime,
  Slot,
} from "@contentflurry/theme-sdk";
import { PostList } from "../components/PostList.tsx";

export function Home({ ctx }: LayoutProps) {
  // In the order the owner put them on the Posts page, with new ones first.
  const posts = (limit: number) => ctx.query("posts", { orderBy: ["postOrder", "asc"], limit });
  return (
    <section>
      <h1 class="visually-hidden">{String(ctx.site.title ?? "My site")}</h1>
      {posts(1).length ? <PostList ctx={ctx} posts={posts} /> : <p>No posts yet.</p>}
    </section>
  );
}

export function Article({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const filed = [doc.data.categories, doc.data.tags]
    .flatMap((ids) => (Array.isArray(ids) ? (ids as string[]) : []))
    .map((id) => ctx.get(id))
    .filter((c) => c !== null);
  const cover = doc.data.cover ? ctx.media(doc.data.cover) : null;
  const by = ctx.author(doc.id);
  return (
    <article class="article">
      <header class="article-head">
        <h1>{String(doc.data.title)}</h1>
        <p class="meta">
          {doc.data.publishedAt ? (
            <time datetime={String(doc.data.publishedAt)}>{formatDate(doc.data.publishedAt)}</time>
          ) : null}
          {by ? <span class="byline">By {by.name}</span> : null}
          <span>{readingTime(doc.data.body)} min read</span>
        </p>
      </header>
      {cover ? (
        <img
          class="cover"
          src={cover.url}
          alt={cover.alt}
          srcset={cover.srcset || undefined}
          sizes={cover.srcset ? "(max-width: 54rem) 100vw, 51rem" : undefined}
          width={cover.width ?? undefined}
          height={cover.height ?? undefined}
        />
      ) : null}
      <Slot name="article.start" />
      <RichText value={doc.data.body} />
      {filed.length ? (
        <p class="filed">
          Filed under{" "}
          {filed.map((c, i) => (
            <>
              {i ? ", " : ""}
              <a href={c.url ?? "#"}>{String(c.data.name)}</a>
            </>
          ))}
        </p>
      ) : null}
      <Slot name="article.end" />
      <Comments ctx={ctx} doc={doc} />
    </article>
  );
}

export function Page({ doc, ctx }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  return (
    <article class="page">
      <h1>{String(doc.data.title ?? doc.data.name ?? "")}</h1>
      {/* Content a plugin brings, such as a book, has the same places as an article. */}
      {doc.type !== "pages" ? <Slot name="article.start" /> : null}
      <RichText value={doc.data.body} />
      {doc.type !== "pages" ? <Slot name="article.end" /> : null}
      <Comments ctx={ctx} doc={doc} />
    </article>
  );
}

/** Everything of a kind, such as `/books`, or the posts that link to one of the owner's own, such as a genre. */
export function List({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  return (
    <section>
      <h1>{String(doc.data.title)}</h1>
      {doc.type === "pages" ? null : (
        <>
          {doc.data.excerpt ? <p class="lede">{String(doc.data.excerpt)}</p> : null}
          <RichText value={doc.data.body} />
        </>
      )}
      <PostList ctx={ctx} posts={ctx.linked(doc, "items")} />
    </section>
  );
}

/** The posts in a category or with a tag. */
export function Archive({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const field = doc.type === "tags" ? "tags" : "categories";
  // In the order the owner put them, or else the newest first.
  const orderBy: QueryOptions["orderBy"] = doc.data.postOrder
    ? [field, "asc"]
    : ["publishedAt", "desc"];
  const posts = (limit: number) =>
    ctx.query("posts", { where: { [field]: doc.id }, orderBy, limit });
  return (
    <section>
      <h1>{String(doc.data.name)}</h1>
      {doc.data.description ? <p class="lede">{String(doc.data.description)}</p> : null}
      <PostList ctx={ctx} posts={posts} />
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
        <form class="search-form" method="get" action="/search">
          <input type="search" name="q" value={search.query} aria-label="Search" />
          <button type="submit">Search</button>
        </form>
      </search>
      {search.query && !search.results.length ? (
        <p role="status">Nothing found for “{search.query}”. Try fewer or other words.</p>
      ) : null}
      {search.close && search.results.length ? (
        <p>No page has exactly “{search.query}”. These are the closest.</p>
      ) : null}
      <ol class="results">
        {search.results.map((r, i) => (
          <li key={r.id} id={`result-${i + 1}`}>
            <h2>
              <a href={r.url ?? "/"}>{String(r.data.title ?? r.data.name ?? "")}</a>
            </h2>
            <p>
              <Highlight text={r.snippet} />
            </p>
          </li>
        ))}
      </ol>
      {search.more ? (
        <a class="button" href={search.more}>
          Show more
        </a>
      ) : null}
    </section>
  );
}
