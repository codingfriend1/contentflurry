import type { LayoutProps } from "@contentflurry/theme-sdk";
import { guideSections, repo } from "../components/data.ts";

const features = [
  {
    title: "You own it",
    text: "Open source and self-hosted. Your words, images and readers' data live in one folder on a computer you control. No account, no lock-in.",
  },
  {
    title: "Claude as a careful helper",
    text: "Ask Claude to draft a post, fix a typo across the site or change a color. It works through permissions you set and proposes drafts you approve.",
  },
  {
    title: "Nothing goes live by accident",
    text: "Edit a live page as a draft, preview it exactly as visitors will see it, publish or schedule it, and roll back any version.",
  },
  {
    title: "Sandboxed plugins and themes",
    text: "Plugins and themes run in a WebAssembly sandbox with no file or network access. You approve what a plugin can do, in plain words, before it runs.",
  },
  {
    title: "Move in from WordPress",
    text: "Copy posts, pages, categories, tags and images from any WordPress site. Every old address keeps working through redirects.",
  },
  {
    title: "Small and fast",
    text: "One process and a SQLite file. Run it on a small server, or export it as plain files and host it free on a static host, like this site.",
  },
];

export function Home({ ctx }: LayoutProps) {
  const sections = guideSections(ctx);
  return (
    <>
      <section class="hero">
        <div class="wrap">
          <p class="eyebrow">Open-source publishing for the AI age</p>
          <h1>A calm place to publish, that you own, with Claude to help.</h1>
          <p class="lede">
            ContentFlurry is an alternative to WordPress. It keeps what made WordPress win (you own
            it, it runs anywhere, anyone can run a site) and rebuilds what's underneath: structured
            content, sandboxed plugins, safe previews, and AI that proposes instead of publishing.
          </p>
          <p class="actions">
            <a class="button primary" href="/guides/install">
              Get started
            </a>
            <a class="button" href="/guides/what-is-contentflurry">
              Read the guides
            </a>
            <a class="button ghost" href={repo}>
              View on GitHub
            </a>
          </p>
          <p class="note">
            Early build: great for trying out and contributing, not yet for production sites.
          </p>
        </div>
      </section>

      <section class="wrap features" aria-label="Why ContentFlurry">
        {features.map((f) => (
          <article key={f.title} class="feature">
            <h2>{f.title}</h2>
            <p>{f.text}</p>
          </article>
        ))}
      </section>

      <section class="wrap beliefs" aria-labelledby="beliefs-title">
        <h2 id="beliefs-title">What we believe</h2>
        <p class="lede">
          ContentFlurry is shaped by ten binding values: you own it, it runs anywhere cheap, it's
          safe by default, the interface is calm and honest, content is structured, AI follows the
          same rules as people, and it stays private. When a choice conflicts with one, the value
          wins.
        </p>
        <div class="belief-links">
          <a href="/guides/values">
            <strong>Our values</strong>
            <span>Ten promises, and how we'd know we broke one</span>
          </a>
          <a href="/guides/how-it-works">
            <strong>How it works</strong>
            <span>One trusted core, sandboxes for everything else</span>
          </a>
          <a href="/guides/security">
            <strong>Security</strong>
            <span>What protects your site today, and what's still being built</span>
          </a>
          <a href="/guides/design-choices">
            <strong>Design choices</strong>
            <span>The trade-offs we made, and why</span>
          </a>
        </div>
      </section>

      <section class="wrap steps" aria-labelledby="steps-title">
        <h2 id="steps-title">From nothing to a published site</h2>
        <ol>
          <li>
            <strong>Install</strong> with Node.js and pnpm, or add it to the Claude desktop app as
            an extension. <a href="/guides/install">Install guide</a>
          </li>
          <li>
            <strong>Bring your content</strong> by importing a WordPress site, or start writing in
            the admin. <a href="/guides/import-from-wordpress">Import guide</a>
          </li>
          <li>
            <strong>Make it yours</strong> with colors, fonts and menus, or your own theme and
            plugins. <a href="/guides/design-and-menus">Design guide</a>
          </li>
          <li>
            <strong>Publish</strong> from your own server, or export plain files to any static host.{" "}
            <a href="/guides/publish-and-host">Hosting guide</a>
          </li>
        </ol>
      </section>

      <section class="wrap guide-index" aria-labelledby="guides-title">
        <h2 id="guides-title">Guides</h2>
        <div class="guide-groups">
          {sections.map((s) => (
            <div key={s.name}>
              <h3>{s.name}</h3>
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
    </>
  );
}
