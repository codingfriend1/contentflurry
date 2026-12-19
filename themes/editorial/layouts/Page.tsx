import { Comments, type LayoutProps, RichText, Slot } from "@contentflurry/theme-sdk";

export function Page({ doc }: LayoutProps) {
  if (!doc) return NotFound();
  return (
    <article class="article page">
      <header class="wrap narrow article-head">
        <h1 class="article-title">{doc.title ?? doc.name}</h1>
      </header>
      {/* Content a plugin brings, such as a book, has the same places as an article. */}
      {doc.type !== "pages" ? <Slot name="article.start" /> : null}
      <div class="wrap narrow article-body">
        <RichText value={doc.body} />
      </div>
      {doc.type !== "pages" ? <Slot name="article.end" /> : null}
      <div class="wrap narrow">
        <Comments doc={doc} />
      </div>
    </article>
  );
}

export function NotFound() {
  return (
    <section class="wrap narrow article-head">
      <h1 class="article-title">Page not found</h1>
      <p>
        Sorry, there's nothing here. <a href="/">Go to the home page</a>.
      </p>
    </section>
  );
}
