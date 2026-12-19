import type { DocumentProps } from "@contentflurry/theme-sdk";
import { repo } from "./data.ts";
import { Logo } from "./Logo.tsx";
import { license } from "./pitch.ts";

export function Shell({ ctx, title, description, children }: DocumentProps) {
  const here = (p: string) =>
    ctx.path === p || ctx.path.startsWith(`${p}/`) ? "pages" : undefined;
  return (
    <html lang={ctx.locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        {description ? <meta name="description" content={description} /> : null}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/_theme/styles.css" />
        <link rel="alternate" type="application/rss+xml" title="ContentFlurry" href="/feed.xml" />
      </head>
      <body>
        <a class="skip" href="#main">
          Skip to content
        </a>
        <header class="top">
          <div class="wrap top-inner">
            <a class="brand" href="/">
              <Logo />
              ContentFlurry
            </a>
            <nav aria-label="Main">
              <a href="/bloggers" aria-current={here("/bloggers")}>
                Bloggers
              </a>
              <a href="/developers" aria-current={here("/developers")}>
                Developers
              </a>
              <a href="/#compare">Compare</a>
              <a href="/guides" aria-current={here("/guides")}>
                Guides
              </a>
              <a href={repo}>GitHub</a>
              <a class="optional cta" href="/guides/install">
                Get started
              </a>
            </nav>
          </div>
        </header>
        <main id="main">{children}</main>
        <footer class="foot">
          <div class="wrap foot-inner">
            <p>
              <strong>ContentFlurry</strong> is open source. {license.promise}. {license.detail}
            </p>
            <p>
              <a href={repo}>Source on GitHub</a> · <a href="/guides/install">Install</a> ·{" "}
              <a href="/guides">Guides</a> · <a href="/feed.xml">Updates feed</a>
            </p>
            <p class="muted">This site is built with ContentFlurry and exported as plain files.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
