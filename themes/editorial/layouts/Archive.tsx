import type { LayoutProps } from "@contentflurry/theme-sdk";
import { CardGrid } from "../components/Card.tsx";
import { categoryCounts, latestPosts, textParts } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

export function Archive({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const all = latestPosts(ctx);
  const field = doc.type === "tag" ? "tags" : "categories";
  // shortcut: filters on `many` references arrive with the `contains` operator; filter here until then.
  const posts = all.filter(
    (p) => Array.isArray(p.data[field]) && (p.data[field] as string[]).includes(doc.id),
  );
  return (
    <>
      <section class="archive-head">
        <div class="wrap">
          <nav class="crumbs" aria-label="Breadcrumb">
            <a href="/">Home</a>
          </nav>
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
          <CardGrid ctx={ctx} posts={posts} counts={categoryCounts(all)} />
        </div>
      </section>
    </>
  );
}
