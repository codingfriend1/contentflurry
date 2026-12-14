import type { DocData, RenderContext } from "@contentflurry/theme-sdk";
import type { Counts } from "./data.ts";

/**
 * Books, if the site defines a `book` type (see the theme's README). Sites without one get an
 * empty list, so the shelf simply doesn't appear.
 */
export function books(ctx: RenderContext): DocData[] {
  let list: DocData[];
  try {
    list = ctx.query("book", { limit: 50 });
  } catch {
    return [];
  }
  // Sorted here so `order` works without being an indexed field.
  const rank = (b: DocData) =>
    typeof b.data.order === "number" ? b.data.order : Number.MAX_SAFE_INTEGER;
  return list.sort((a, b) => rank(a) - rank(b));
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Where a book's tile goes: its chapters on this site, else its own link. */
function tileLink(ctx: RenderContext, book: DocData): string {
  const series = typeof book.data.series === "string" ? ctx.get(book.data.series) : null;
  return series?.url ?? (str(book.data.link) || "#");
}

/** The home page's shelf: one cover tile per book. */
export function BookShelf({
  ctx,
  list,
  counts,
}: {
  ctx: RenderContext;
  list: DocData[];
  counts: Counts;
}) {
  return (
    <div class="shelf">
      {list.map((b) => {
        const cover = b.data.cover ? ctx.media(b.data.cover) : null;
        const chapters = typeof b.data.series === "string" ? (counts.get(b.data.series) ?? 0) : 0;
        return (
          <a key={b.id} class="shelf-book" href={tileLink(ctx, b)}>
            <span class="shelf-cover">
              {cover ? <img src={cover.url} alt="" loading="lazy" /> : null}
            </span>
            <span class="shelf-title">{str(b.data.title)}</span>
            {chapters ? (
              <span class="meta">{chapters === 1 ? "1 chapter" : `${chapters} chapters`}</span>
            ) : null}
          </a>
        );
      })}
    </div>
  );
}

/** The full list, with each book's description and buying link, for the books page. */
export function BookList({ ctx, list }: { ctx: RenderContext; list: DocData[] }) {
  return (
    <div class="book-list">
      {list.map((b) => {
        const cover = b.data.cover ? ctx.media(b.data.cover) : null;
        const series = typeof b.data.series === "string" ? ctx.get(b.data.series) : null;
        return (
          <article key={b.id} class="book" id={str(b.data.slug) || undefined}>
            <div class="book-cover">
              {str(b.data.badge) ? <span class="book-badge">{str(b.data.badge)}</span> : null}
              {cover ? (
                <img
                  src={cover.url}
                  alt={cover.alt || `${str(b.data.title)} cover`}
                  loading="lazy"
                />
              ) : null}
            </div>
            <div class="book-body">
              <h2 class="book-title">{str(b.data.title)}</h2>
              {str(b.data.tagline) ? <p class="book-tagline">{str(b.data.tagline)}</p> : null}
              {str(b.data.description)
                .split(/\n{2,}/)
                .filter(Boolean)
                .map((para, i) => (
                  <p key={i}>{para}</p>
                ))}
              <p class="book-actions">
                {str(b.data.link) ? (
                  <a class="button" href={str(b.data.link)} rel="noopener">
                    {str(b.data.linkLabel) || "Get the book"} →
                  </a>
                ) : null}
                {series?.url ? <a href={series.url}>Read the chapters here</a> : null}
              </p>
              {str(b.data.formats) ? <p class="meta">{str(b.data.formats)}</p> : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}
