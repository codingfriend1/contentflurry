import { type Layout, type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { Guides } from "./Guides.tsx";

// Pages whose content is made from other documents rather than their own text.
const built: Record<string, Layout> = { guides: Guides };

export function Page({ doc, ...page }: LayoutProps) {
  if (!doc) return NotFound();
  const own = built[String(doc.slug)];
  if (own) return own({ doc, ...page });
  return (
    <article class="wrap narrow">
      <h1>{doc.title}</h1>
      <div class="prose">
        <RichText value={doc.body} />
      </div>
    </article>
  );
}

export function NotFound() {
  return (
    <section class="wrap narrow notfound">
      <h1>Page not found</h1>
      <p>
        There's nothing at this address. Try the <a href="/">home page</a> or the{" "}
        <a href="/guides">guides</a>.
      </p>
    </section>
  );
}
