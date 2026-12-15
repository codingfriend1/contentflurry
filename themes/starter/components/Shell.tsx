import { type DocumentProps, Slot } from "@contentflurry/theme-sdk";

export function Shell({ ctx, title, description, children }: DocumentProps) {
  const siteTitle = String(ctx.site.title ?? "My site");
  const nav = ctx.query("page", { limit: 8 });
  return (
    <html lang={ctx.locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        {description ? <meta name="description" content={description} /> : null}
        <link rel="stylesheet" href="/_theme/styles.css" />
        <link rel="stylesheet" href="/_theme/tokens.css" />
      </head>
      {/* The owner's options (theme.json) become classes, so styles.css can follow them. */}
      <body
        class={
          [
            ctx.options.showSummaries === false ? "opt-no-summaries" : "",
            ctx.options.showDates === false ? "opt-no-dates" : "",
          ]
            .filter(Boolean)
            .join(" ") || undefined
        }
      >
        <a class="skip" href="#main">
          Skip to content
        </a>
        <header class="site-header">
          <div class="wrap">
            <a class="brand" href="/">
              {siteTitle}
            </a>
            {ctx.site.tagline ? <p class="tagline">{String(ctx.site.tagline)}</p> : null}
            <nav aria-label="Main">
              <a href="/">Home</a>
              {nav.map((p) => (
                <a key={p.id} href={p.url ?? "#"}>
                  {String(p.data.title)}
                </a>
              ))}
              {ctx.member ? (
                <a href="/account">{ctx.member === "member" ? "Your account" : "Sign in"}</a>
              ) : null}
            </nav>
          </div>
        </header>
        <Slot name="top" />
        <main id="main" class="wrap">
          {children}
        </main>
        <Slot name="footer" />
        <footer class="site-footer">
          <div class="wrap">
            © {ctx.now.slice(0, 4)} {siteTitle}
          </div>
        </footer>
      </body>
    </html>
  );
}
