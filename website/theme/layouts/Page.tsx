import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { Guides } from "./Guides.tsx";

// Pages whose content is made from other documents rather than their own text.
const built: Record<string, (props: LayoutProps) => unknown> = { guides: Guides };

export function Page({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const own = built[String(doc.data.slug)];
  if (own) return own({ ctx, doc });
  return (
    <article class="wrap narrow">
      <h1>{String(doc.data.title ?? "")}</h1>
      <div class="prose">
        <RichText value={doc.data.body} />
      </div>
    </article>
  );
}

export function NotFound(_: LayoutProps) {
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
