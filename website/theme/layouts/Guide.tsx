import { headings, type LayoutProps, RichText, readingTime } from "@contentflurry/theme-sdk";
import { DocsSearch } from "../components/DocsSearch.tsx";
import { repo, sectionsOf } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

/** One guide, or one page of the docs for developers. */
export async function Guide({ doc, content }: LayoutProps) {
  if (!doc) return NotFound();
  const docs = doc.type === "docs";
  const sections = await sectionsOf(content, docs ? "docs" : "guides");
  const all = sections.flatMap((s) => s.pages);
  const at = all.findIndex((g) => g.id === doc.id);
  const prev = at > 0 ? all[at - 1] : null;
  const next = at >= 0 && at < all.length - 1 ? all[at + 1] : null;
  const toc = headings(doc.body).filter((h) => h.level === 2);
  const list = (pages: typeof all) => (
    <ul>
      {pages.map((g) => (
        <li key={g.id}>
          <a href={g.url} aria-current={g.id === doc.id ? "page" : undefined}>
            {g.title}
          </a>
        </li>
      ))}
    </ul>
  );
  return (
    <div class={docs ? "wrap docs for-developers" : "wrap docs for-everyone"}>
      {docs ? <DocsSearch /> : null}
      <nav class="sidebar" aria-label={docs ? "Docs" : "Guides"}>
        {sections.map((s) =>
          docs ? (
            <details key={s.name} open={s.name === doc.section}>
              <summary>{s.name}</summary>
              {list(s.pages)}
            </details>
          ) : (
            <div key={s.name}>
              <h2>{s.name}</h2>
              {list(s.pages)}
            </div>
          ),
        )}
      </nav>
      <article class="guide">
        <p class="eyebrow">
          {doc.section}
          {docs && doc.section !== "Reference" && doc.section !== "Learn"
            ? ` · ${readingTime(doc.body)} min read`
            : ""}
        </p>
        <h1>{doc.title}</h1>
        {doc.summary ? <p class="lede">{doc.summary}</p> : null}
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
          <RichText value={doc.body} />
        </div>
        <nav class="pager" aria-label="Next and previous pages">
          {prev ? (
            <a class="prev" href={prev.url}>
              <span>Previous</span>
              {prev.title}
            </a>
          ) : (
            <span />
          )}
          {next ? (
            <a class="next" href={next.url}>
              <span>Next</span>
              {next.title}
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
