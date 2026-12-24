import {
  Comments,
  formatDate,
  Highlight,
  type LayoutProps,
  RichText,
  readingTime,
  Slot,
} from "@contentflurry/theme-sdk";
import { type Find, PostList } from "../components/PostList.tsx";

export async function Home({ content, branding, options, media }: LayoutProps) {
  // In the order the owner put them on the Posts page, with new ones first.
  const find: Find = (how) => content.posts.find({ ...how, sort: { order: 1 } });
  return (
    <section>
      <h1 class="visually-hidden">{branding.title ?? "My site"}</h1>
      {(await content.posts.find({ limit: 1 }).count()) ? (
        <PostList find={find} options={options} media={media} />
      ) : (
        <p>No posts yet.</p>
      )}
    </section>
  );
}

export async function Article({ doc, media }: LayoutProps) {
  if (!doc) return NotFound();
  const filed = [...(await doc.related("categories")), ...(await doc.related("tags"))];
  const cover = media.get(doc.cover);
  const authors = await doc.authors();
  return (
    <article class="article">
      <header class="article-head">
        <h1>{doc.title}</h1>
        <p class="meta">
          {doc.publishedAt ? (
            <time datetime={doc.publishedAt}>{formatDate(doc.publishedAt)}</time>
          ) : null}
          {authors.length ? (
            <span class="byline">By {authors.map((a) => a.name).join(", ")}</span>
          ) : null}
          <span>{readingTime(doc.body)} min read</span>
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
      <RichText value={doc.body} />
      {filed.length ? (
        <p class="filed">
          Filed under{" "}
          {filed.map((c, i) => (
            <>
              {i ? ", " : ""}
              <a href={c.url ?? "#"}>{c.name}</a>
            </>
          ))}
        </p>
      ) : null}
      <Slot name="article.end" />
      <Comments doc={doc} />
    </article>
  );
}

export function Page({ doc }: LayoutProps) {
  if (!doc) return NotFound();
  return (
    <article class="page">
      <h1>{doc.title ?? doc.name}</h1>
      {/* Content a plugin brings, such as a book, has the same places as an article. */}
      {doc.type !== "pages" ? <Slot name="article.start" /> : null}
      <RichText value={doc.body} />
      {doc.type !== "pages" ? <Slot name="article.end" /> : null}
      <Comments doc={doc} />
    </article>
  );
}

/** Everything of a kind, such as `/books`, or the posts that link to one of the owner's own, such as a genre. */
export function List({ doc, options, media }: LayoutProps) {
  if (!doc) return NotFound();
  return (
    <section>
      <h1>{doc.title}</h1>
      {/* The text of a page such as `/books` is only links, for a theme without this layout. */}
      {doc.listOf ? null : (
        <>
          {doc.excerpt ? <p class="lede">{doc.excerpt}</p> : null}
          <RichText value={doc.body} />
        </>
      )}
      <PostList find={(how) => doc.related("items", how)} options={options} media={media} />
    </section>
  );
}

/** The posts in a category or with a tag. */
export async function Archive({ doc, content, options, media }: LayoutProps) {
  if (!doc) return NotFound();
  const field = doc.type === "tags" ? "tags" : "categories";
  const own = (await content.posts.order({ [field]: doc.id })).length > 0;
  const find: Find = (how) =>
    content.posts.find({
      ...how,
      query: { [field]: doc.id },
      // In the order the owner put them, or else the newest first.
      sort: own ? { [field]: 1 } : { publishedAt: -1 },
    });
  return (
    <section>
      <h1>{doc.name}</h1>
      {doc.description ? <p class="lede">{doc.description}</p> : null}
      <PostList find={find} options={options} media={media} />
    </section>
  );
}

export function NotFound() {
  return (
    <section class="page">
      <h1>Page not found</h1>
      <p>
        Sorry, there's nothing here. <a href="/">Go to the home page</a>.
      </p>
    </section>
  );
}

export function Search({ search }: LayoutProps) {
  if (!search) return NotFound();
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
              <a href={r.url ?? "/"}>{r.title ?? r.name}</a>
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
