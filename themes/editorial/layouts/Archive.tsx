import { type LayoutProps, type QueryOptions, RichText } from "@contentflurry/theme-sdk";
import { CardGrid, listStep } from "../components/Card.tsx";
import { categoryCounts, noCounts, textParts } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

/** Everything of a kind, such as `/books`, or the posts that link to one of the owner's own, such as a genre. */
export function List({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const written = doc.type !== "pages";
  const cover = written && doc.data.cover ? ctx.media(doc.data.cover) : null;
  const posts = ctx.linked(doc, "items");
  return (
    <>
      <section class="archive-head">
        <div class="wrap">
          <h1>{String(doc.data.title)}</h1>
          {written && doc.data.excerpt ? (
            <p class="archive-text">{String(doc.data.excerpt)}</p>
          ) : null}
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
      {written && doc.data.body ? (
        <div class="wrap narrow article-body">
          <RichText value={doc.data.body} />
        </div>
      ) : null}
      <section class="section">
        <div class="wrap">
          <CardGrid ctx={ctx} posts={posts} counts={noCounts} step={listStep(ctx)} title="h2" />
        </div>
      </section>
    </>
  );
}

export function Archive({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const field = doc.type === "tags" ? "tags" : "categories";
  const where = { [field]: doc.id };
  // In the order the owner put them, or else the newest first.
  const orderBy: QueryOptions["orderBy"] = doc.data.postOrder
    ? [field, "asc"]
    : ["publishedAt", "desc"];
  // Counted without their texts; only the ones shown are read whole.
  const total = ctx.query("posts", { where, limit: 500, fields: [] }).length;
  const posts = (limit: number) => ctx.query("posts", { where, orderBy, limit });
  return (
    <>
      <section class="archive-head">
        <div class="wrap">
          <h1>{String(doc.data.name)}</h1>
          {doc.data.description ? (
            <p class="archive-text">
              {textParts(String(doc.data.description)).map((part, i) =>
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
            ctx={ctx}
            posts={posts}
            counts={categoryCounts(ctx)}
            step={listStep(ctx)}
            title="h2"
          />
        </div>
      </section>
    </>
  );
}
