import type { LayoutProps } from "@contentflurry/theme-sdk";
import { CardGrid, listStep } from "../components/Card.tsx";
import { categoryCounts, noCounts, textParts } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

/** Everything of a kind, such as `/books`. */
export function List({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  return (
    <>
      <section class="archive-head">
        <div class="wrap">
          <h1>{String(doc.data.title)}</h1>
        </div>
      </section>
      <section class="section">
        <div class="wrap">
          <CardGrid
            ctx={ctx}
            posts={ctx.linked(doc, "items")}
            counts={noCounts}
            step={listStep(ctx)}
            title="h2"
          />
        </div>
      </section>
    </>
  );
}

export function Archive({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const where = { [doc.type === "tag" ? "tags" : "categories"]: doc.id };
  // Counted without their texts; only the ones shown are read whole.
  const total = ctx.query("post", { where, limit: 500, fields: [] }).length;
  const posts = (limit: number) =>
    ctx.query("post", { where, orderBy: ["publishedAt", "desc"], limit });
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
