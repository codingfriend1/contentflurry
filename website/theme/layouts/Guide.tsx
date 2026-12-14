import { headings, type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { guideSections, repo } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

export function Guide({ ctx, doc }: LayoutProps) {
  if (!doc) return NotFound({ ctx, doc });
  const sections = guideSections(ctx);
  const all = sections.flatMap((s) => s.guides);
  const at = all.findIndex((g) => g.id === doc.id);
  const prev = at > 0 ? all[at - 1] : null;
  const next = at >= 0 && at < all.length - 1 ? all[at + 1] : null;
  const toc = headings(doc.data.body).filter((h) => h.level === 2);
  return (
    <div class="wrap docs">
      <nav class="sidebar" aria-label="Guides">
        {sections.map((s) => (
          <div key={s.name}>
            <h2>{s.name}</h2>
            <ul>
              {s.guides.map((g) => (
                <li key={g.id}>
                  <a href={g.url ?? "#"} aria-current={g.id === doc.id ? "page" : undefined}>
                    {String(g.data.title)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <article class="guide">
        <p class="eyebrow">{String(doc.data.section ?? "Guides")}</p>
        <h1>{String(doc.data.title)}</h1>
        {doc.data.summary ? <p class="lede">{String(doc.data.summary)}</p> : null}
        {toc.length > 2 ? (
          <nav class="toc" aria-label="On this page">
            <h2>On this page</h2>
            <ul>
              {toc.map((h) => (
                <li key={h.id}>
                  <a href={`#${h.id}`}>{h.text}</a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <div class="prose">
          <RichText value={doc.data.body} />
        </div>
        <nav class="pager" aria-label="Next and previous guides">
          {prev ? (
            <a class="prev" href={prev.url ?? "#"}>
              <span>Previous</span>
              {String(prev.data.title)}
            </a>
          ) : (
            <span />
          )}
          {next ? (
            <a class="next" href={next.url ?? "#"}>
              <span>Next</span>
              {String(next.data.title)}
            </a>
          ) : null}
        </nav>
        <p class="muted edit">
          Something unclear or wrong? <a href={`${repo}/issues`}>Open an issue on GitHub</a>.
        </p>
      </article>
    </div>
  );
}
