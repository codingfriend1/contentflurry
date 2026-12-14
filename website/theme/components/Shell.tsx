import type { DocumentProps } from "@contentflurry/theme-sdk";
import { repo } from "./data.ts";

export function Shell({ ctx, title, description, children }: DocumentProps) {
  const here = (p: string) => (ctx.path === p || ctx.path.startsWith(`${p}/`) ? "page" : undefined);
  return (
    <html lang={ctx.locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        {description ? <meta name="description" content={description} /> : null}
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
              <span class="mark" aria-hidden="true" />
              ContentFlurry
            </a>
            <nav aria-label="Main">
              <a href="/guides/what-is-contentflurry" aria-current={here("/guides")}>
                Guides
              </a>
              <a href="/guides/values" aria-current={here("/guides/values")}>
                Values
              </a>
              <a class="optional" href="/guides/install">
                Get started
              </a>
              <a href={repo}>GitHub</a>
            </nav>
          </div>
        </header>
        <main id="main">{children}</main>
        <footer class="foot">
          <div class="wrap foot-inner">
            <p>
              <strong>ContentFlurry</strong> is open source: the core under AGPL-3.0, the SDKs and
              themes under Apache-2.0.
            </p>
            <p>
              <a href={repo}>Source on GitHub</a> · <a href="/guides/install">Install</a> ·{" "}
              <a href="/feed.xml">Updates feed</a>
            </p>
            <p class="muted">This site is built with ContentFlurry and exported as plain files.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
