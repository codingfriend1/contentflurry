import { headings, type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { menuOf, repo } from "../components/data.ts";
import { NotFound } from "./Page.tsx";

/** A guide or a page of the docs, between the menu of all of them and what's on this one. */
export async function Guide({ doc, content }: LayoutProps) {
  if (!doc) return NotFound();
  const parts = await menuOf(content);
  const all = parts.flatMap((part) => part.sections.flatMap((section) => section.pages));
  const at = all.findIndex((page) => page.url === doc.url);
  const prev = all[at - 1];
  const next = all[at + 1];
  // A page with many headings, such as a reference, lists only the main ones.
  const found = headings(doc.body).filter((h) => h.level <= 3);
  const toc = found.length > 24 ? found.filter((h) => h.level === 2) : found;
  const contents = (
    <ul>
      {toc.map((h) => (
        <li key={h.id} class={h.level === 3 ? "deeper" : undefined}>
          <a href={`#${h.id}`}>{h.text}</a>
        </li>
      ))}
    </ul>
  );
  return (
    <div class="docs">
      <a class="menu-link" href="#menu">
        Menu
      </a>
      <nav class="menu" id="menu" aria-label="All pages">
        {parts.map((part) => (
          <div key={part.name}>
            <h2>{part.name}</h2>
            {part.sections.map((section) => (
              <details key={section.name} open={section.name === doc.section}>
                <summary>{section.name}</summary>
                <ul>
                  {section.pages.map((page) => (
                    <li key={page.url}>
                      <a href={page.url} aria-current={page.url === doc.url ? "page" : undefined}>
                        {page.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        ))}
      </nav>
      <article class={doc.type === "docs" ? "guide" : "guide for-everyone"}>
        <h1>{doc.title}</h1>
        {doc.summary ? <p class="lede">{doc.summary}</p> : null}
        {toc.length > 1 ? (
          <details class="toc-small">
            <summary>On this page</summary>
            {contents}
          </details>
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
          ) : null}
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
      {toc.length > 1 ? (
        <nav class="toc" aria-label="On this page">
          <h2>On this page</h2>
          {contents}
        </nav>
      ) : null}
    </div>
  );
}
