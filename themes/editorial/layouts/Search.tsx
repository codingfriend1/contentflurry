import { formatDate, Highlight, type LayoutProps } from "@contentflurry/theme-sdk";
import { NotFound } from "./Page.tsx";

export function Search({ search }: LayoutProps) {
  if (!search) return NotFound();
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
                  <a href={r.url ?? "/"}>{r.title ?? r.name}</a>
                </h2>
                {r.publishedAt ? <p class="meta">{formatDate(r.publishedAt)}</p> : null}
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
