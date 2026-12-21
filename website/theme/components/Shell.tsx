import type { DocumentProps } from "@contentflurry/theme-sdk";
import { repo } from "./data.ts";
import { Logo } from "./Logo.tsx";
import { license } from "./pitch.ts";

export function Shell({ title, children, path, locale }: DocumentProps) {
  const here = (p: string) => (path === p || path?.startsWith(`${p}/`) ? "pages" : undefined);
  return (
    <html lang={locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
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
              <a class="optional" href="/#compare">
                Compare
              </a>
              <a href="/guides" aria-current={here("/guides")}>
                Guides
              </a>
              <a href="/docs" aria-current={here("/docs")}>
                Docs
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
              <strong>ContentFlurry</strong> is open source. {license.terms}. {license.detail}
            </p>
            <p>
              <a href={repo}>Source on GitHub</a> · <a href="/guides/install">Install</a> ·{" "}
              <a href="/guides">Guides</a> · <a href="/docs">Docs</a> ·{" "}
              <a href="/feed.xml">Updates feed</a>
            </p>
            <p class="muted">
              Everything here is provided “as is”, without warranty of any kind.{" "}
              <a href="/disclaimer">Disclaimer</a>
            </p>
            <p class="muted">
              Not affiliated with or endorsed by WordPress, Anthropic, Hostinger or any other
              company named here. Their names belong to them.
            </p>
            <p class="muted">This site is built with ContentFlurry and exported as plain files.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
