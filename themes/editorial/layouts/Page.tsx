import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { BookList, books } from "../components/Books.tsx";

export function Page({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  return (
    <article class="article page">
      <header class="wrap narrow article-head">
        <h1 class="article-title">{String(doc.data.title ?? doc.data.name ?? "")}</h1>
      </header>
      <div class="wrap narrow article-body">
        <RichText value={doc.data.body} />
      </div>
      {/* A page with the slug `books` lists the site's books after its own text. */}
      {doc.data.slug === "books" ? (
        <div class="wrap">
          <BookList ctx={ctx} list={books(ctx)} />
        </div>
      ) : null}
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
