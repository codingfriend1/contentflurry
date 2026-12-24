import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { CardGrid, listStep } from "../components/Card.tsx";
import { categoryCounts, noCounts, textParts } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

/** Everything of a kind, such as `/books`, or the posts that link to one of the owner's own, such as a genre. */
export function List({ doc, ...page }: LayoutProps) {
  if (!doc) return NotFound();
  // The text of a page such as `/books` is only links, for a theme without this layout.
  const written = !doc.listOf;
  const cover = page.media.get(doc.cover);
  return (
    <>
      <section class="archive-head">
        <div class="wrap">
          <h1>{doc.title}</h1>
          {written && doc.excerpt ? <p class="archive-text">{doc.excerpt}</p> : null}
        </div>
      </section>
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
      {written && doc.body ? (
        <div class="wrap narrow article-body">
          <RichText value={doc.body} />
        </div>
      ) : null}
      <section class="section">
        <div class="wrap">
          <CardGrid
            find={(how) => doc.related("items", how)}
            counts={noCounts}
            step={listStep(page)}
            media={page.media}
            title="h2"
          />
        </div>
      </section>
    </>
  );
}

export async function Archive({ doc, ...page }: LayoutProps) {
  if (!doc) return NotFound();
  const { posts } = page.content;
  const field = doc.type === "tags" ? "tags" : "categories";
  const query = { [field]: doc.id };
  // In the order the owner put them, or else the newest first.
  const own = (await posts.order(query)).length > 0;
  const sort = own ? ({ [field]: 1 } as const) : ({ publishedAt: -1 } as const);
  const total = await posts.find({ query }).count();
  return (
    <>
      <section class="archive-head">
        <div class="wrap">
          <h1>{doc.name}</h1>
          {doc.description ? (
            <p class="archive-text">
              {textParts(doc.description).map((part, i) =>
                part.url ? (
                  <a key={i} href={part.url} rel="noopener">
                    {part.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "")}
                  </a>
                ) : (
                  part.text
                ),
              )}
            </p>
          ) : null}
          <p class="meta">{total === 1 ? "1 article" : `${total} articles`}</p>
        </div>
      </section>
      <section class="section">
        <div class="wrap">
          <CardGrid
            find={(how) => posts.find({ ...how, query, sort })}
            counts={await categoryCounts(page)}
            step={listStep(page)}
            media={page.media}
            title="h2"
          />
        </div>
      </section>
    </>
  );
}
