import type { LayoutProps } from "@contentflurry/theme-sdk";
import { guideSections } from "../components/data.ts";

/** Every guide, by section, at /guides. */
export function Guides({ ctx }: LayoutProps) {
  return (
    <section class="wrap guide-index" aria-labelledby="guides-title">
      <h1 id="guides-title">Guides</h1>
      <p class="lede">How to use ContentFlurry, build on it, and why it works the way it does.</p>
      <div class="guide-groups">
        {guideSections(ctx).map((s) => (
          <div key={s.name}>
            <h2>{s.name}</h2>
            <ul>
              {s.guides.map((g) => (
                <li key={g.id}>
                  <a href={g.url ?? "#"}>{String(g.data.title)}</a>
                  {g.data.summary ? <span class="muted">{String(g.data.summary)}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
