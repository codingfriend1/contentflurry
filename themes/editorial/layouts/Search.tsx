import {
  formatDate,
  Highlight,
  type LayoutProps,
  type RenderContext,
} from "@contentflurry/theme-sdk";

export function Search({ ctx }: LayoutProps) {
  const search: NonNullable<RenderContext["search"]> = ctx.search ?? { query: "", results: [] };
  const count = search.results.length;
  return (
    <>
      <section class="archive-head">
        <div class="wrap">
          <h1>Search</h1>
          <search>
            <form class="search-form" method="get" action="/search">
              <label class="visually-hidden" for="search-page-q">
                Search articles
              </label>
              <input id="search-page-q" type="search" name="q" value={search.query} />
              <button type="submit">Search</button>
            </form>
          </search>
          {search.query ? (
            <p class="meta" role="status">
              {count === 0
                ? `Nothing found for “${search.query}”.`
                : search.close
                  ? `No page has exactly “${search.query}”. These are the closest.`
                  : `${search.more ? `The first ${count}` : count} ${count === 1 ? "result" : "results"} for “${search.query}”`}
            </p>
          ) : null}
        </div>
      </section>
      <section class="section">
        <div class="wrap narrow">
          <ol class="search-results">
            {search.results.map((r, i) => (
              <li key={r.id} id={`result-${i + 1}`}>
                <h2>
                  <a href={r.url ?? "/"}>{String(r.data.title ?? r.data.name ?? "")}</a>
                </h2>
                {r.data.publishedAt ? <p class="meta">{formatDate(r.data.publishedAt)}</p> : null}
                <p>
                  <Highlight text={r.snippet} />
                </p>
              </li>
            ))}
          </ol>
          {search.more ? (
            <p>
              <a class="button" href={search.more}>
                Show more
              </a>
            </p>
          ) : null}
        </div>
      </section>
    </>
  );
}
