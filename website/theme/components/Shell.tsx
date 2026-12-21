import type { DocumentProps } from "@contentflurry/theme-sdk";
import { repo } from "./data.ts";
import { Logo } from "./Logo.tsx";
import { license } from "./pitch.ts";

/** Search and the light and dark switch are made to work by ../../site.js. */
export function Shell({ title, children, path, locale }: DocumentProps) {
  const examples = path === "/examples";
  const news = path?.startsWith("/news");
  const docs = path?.startsWith("/docs") || path?.startsWith("/guides");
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
      <body class={path === "/" ? "home" : undefined}>
        <a class="skip" href="#main">
          Skip to content
        </a>
        <header class="top">
          <a class="brand" href="/">
            <Logo />
            ContentFlurry
          </a>
          <a class="find" href="/docs">
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <circle cx="7" cy="7" r="4.5" />
              <path d="m10.5 10.5 3.5 3.5" />
            </svg>
            <span>Search</span>
            <kbd>⌘K</kbd>
          </a>
          <nav aria-label="Main">
            <a href="/docs" aria-current={docs ? "true" : undefined}>
              Docs
            </a>
            <a href="/examples" aria-current={examples ? "page" : undefined}>
              Examples
            </a>
            <a href="/news" aria-current={news ? "true" : undefined}>
              News
            </a>
            <a href={repo}>GitHub</a>
          </nav>
          <button class="shade" type="button" hidden>
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <circle cx="8" cy="8" r="6" />
              <path class="filled" d="M8 2a6 6 0 0 1 0 12z" />
            </svg>
            <span class="visually-hidden">Dark colors</span>
          </button>
        </header>
        <main id="main">{children}</main>
        <footer class="foot">
          <p>
            {license} Provided “as is”, without warranty: see the{" "}
            <a href="/disclaimer">disclaimer</a>.
          </p>
          <p>
            Not affiliated with or endorsed by WordPress, Anthropic, Hostinger or any other company
            named here. This site is built with ContentFlurry.
          </p>
        </footer>
      </body>
    </html>
  );
}
