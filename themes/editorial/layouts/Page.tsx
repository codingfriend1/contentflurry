import { Comments, type LayoutProps, RichText, Slot } from "@contentflurry/theme-sdk";

export function Page({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  return (
    <article class="article page">
      <header class="wrap narrow article-head">
        <h1 class="article-title">{String(doc.data.title ?? doc.data.name ?? "")}</h1>
      </header>
      {/* Content a plugin brings, such as a book, has the same places as an article. */}
      {doc.type !== "pages" ? <Slot name="article.start" /> : null}
      <div class="wrap narrow article-body">
        <RichText value={doc.data.body} />
      </div>
      {doc.type !== "pages" ? <Slot name="article.end" /> : null}
      <div class="wrap narrow">
        <Comments ctx={ctx} doc={doc} />
      </div>
    </article>
  );
}

export function NotFound(_: LayoutProps) {
  return (
    <section class="wrap narrow article-head">
      <h1 class="article-title">Page not found</h1>
      <p>
        Sorry, there's nothing here. <a href="/">Go to the home page</a>.
      </p>
    </section>
  );
}
