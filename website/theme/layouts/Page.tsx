import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";

export function Page({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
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
        <a href="/guides/what-is-contentflurry">guides</a>.
      </p>
    </section>
  );
}
