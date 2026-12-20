import type { LayoutProps } from "@contentflurry/theme-sdk";
import { type Section, sectionsOf } from "../components/data.ts";

export const SectionLists = ({ sections }: { sections: Section[] }) => (
  <div class="guide-groups">
    {sections.map((s) => (
      <div key={s.name}>
        <h2>{s.name}</h2>
        <ul>
          {s.pages.map((g) => (
            <li key={g.id}>
              <a href={g.url}>{g.title}</a>
              {g.summary ? <span class="muted">{g.summary}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    ))}
  </div>
);

/** Every guide, by section, at /guides. */
export async function Guides({ content }: LayoutProps) {
  return (
    <section class="wrap guide-index" aria-labelledby="guides-title">
      <h1 id="guides-title">Guides</h1>
      <p class="lede">
        How to use ContentFlurry, and why it works the way it does. Building something? See the{" "}
        <a href="/docs">docs for developers</a>.
      </p>
      <SectionLists sections={await sectionsOf(content, "guides")} />
    </section>
  );
}
