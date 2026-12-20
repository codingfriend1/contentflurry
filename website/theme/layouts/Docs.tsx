import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { DocsSearch } from "../components/DocsSearch.tsx";
import { sectionsOf } from "../components/data.ts";
import { SectionLists } from "./Guides.tsx";

const starts = [
  {
    title: "Keep something new",
    text: "Events, books or products, each with an editor, pages and an API.",
    link: "/docs/content-types",
  },
  {
    title: "Change how it looks",
    text: "Start from a theme that works, and change one file at a time.",
    link: "/docs/first-theme",
  },
  {
    title: "Add a feature",
    text: "A form, a vote, an email or a payment. One file is a plugin.",
    link: "/docs/first-plugin",
  },
  {
    title: "Connect an app",
    text: "Read and write content from any language, with OpenAPI.",
    link: "/docs/web-api",
  },
];

/** The front page of the docs for developers, at /docs. Its text is the code sample. */
export async function Docs({ doc, content }: LayoutProps) {
  const sections = await sectionsOf(content, "docs");
  return (
    <div class="wrap docs-home">
      <section class="docs-intro" aria-labelledby="docs-title">
        <div>
          <h1 id="docs-title">Build with ContentFlurry</h1>
          <p class="lede">
            Plain TypeScript, a few ideas, and the same words everywhere. Build a small site in 20
            minutes, and you'll have met all of it.
          </p>
          <p class="actions">
            <a class="button primary" href="/docs/learn-in-20-minutes">
              Learn it in 20 minutes
            </a>
            <a class="button" href="/docs/building-blocks">
              See the building blocks
            </a>
          </p>
        </div>
        <div class="prose">
          <RichText value={doc?.body} />
        </div>
      </section>
      <DocsSearch />
      <section aria-labelledby="starts-title">
        <h2 id="starts-title">What do you want to do?</h2>
        <div class="belief-links">
          {starts.map((s) => (
            <a key={s.link} href={s.link}>
              <strong>{s.title}</strong>
              <span>{s.text}</span>
            </a>
          ))}
        </div>
      </section>
      <section class="all-docs" aria-labelledby="all-title">
        <h2 id="all-title">Everything in the docs</h2>
        <SectionLists sections={sections} />
      </section>
    </div>
  );
}
