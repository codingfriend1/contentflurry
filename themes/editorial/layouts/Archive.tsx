import type { LayoutProps } from "@contentflurry/theme-sdk";
import { CardGrid, listStep } from "../components/Card.tsx";
import { categoryCounts, latestPosts, textParts } from "../components/data.ts";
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
            counts={categoryCounts([])}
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
  const posts = ctx.query("post", {
    where: { [doc.type === "tag" ? "tags" : "categories"]: doc.id },
    orderBy: ["publishedAt", "desc"],
    limit: 500,
  });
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
          <p class="meta">{posts.length === 1 ? "1 article" : `${posts.length} articles`}</p>
        </div>
      </section>
      <section class="section">
        <div class="wrap">
          <CardGrid
            ctx={ctx}
            posts={posts}
            counts={categoryCounts(latestPosts(ctx))}
            step={listStep(ctx)}
            title="h2"
          />
        </div>
      </section>
    </>
  );
}
