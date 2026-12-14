import {
  type DocData,
  type DocumentProps,
  type RenderContext,
  Slot,
} from "@contentflurry/theme-sdk";

interface NavItem {
  label: string;
  url: string;
}

/** The `main` navigation menu if there is one, else the site's pages. */
function menu(ctx: RenderContext): NavItem[] {
  const nav = ctx.bySlug("navigation", "main");
  const items =
    nav && Array.isArray(nav.data.items) ? (nav.data.items as Partial<NavItem>[]) : null;
  if (items) {
    return items
      .filter((i) => typeof i.label === "string" && typeof i.url === "string")
      .map((i) => ({ label: String(i.label), url: String(i.url) }));
  }
  return ctx
    .query("page", { limit: 8 })
    .filter((p: DocData) => p.url)
    .map((p) => ({ label: String(p.data.title), url: p.url as string }));
}

export function Shell({ ctx, title, description, children }: DocumentProps) {
  const siteTitle = String(ctx.site.title ?? "My site");
  const tagline = ctx.site.tagline ? String(ctx.site.tagline) : "";
  const logo = ctx.site.logo ? ctx.media(ctx.site.logo) : null;
  const items = menu(ctx);
  const oldest = ctx.query("post", { orderBy: ["publishedAt", "asc"], limit: 1 })[0];
  const since =
    typeof oldest?.data.publishedAt === "string" ? oldest.data.publishedAt.slice(0, 4) : "";
  const year = ctx.now.slice(0, 4);
  return (
    <html lang={ctx.locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        {description || tagline ? (
          <meta name="description" content={description ?? tagline} />
        ) : null}
        <link
          rel="preload"
          href="/_theme/fonts/source-serif-4-latin-wght-normal.woff2"
          as="font"
          type="font/woff2"
          crossorigin=""
        />
        <link rel="stylesheet" href="/_theme/styles.css" />
        <link rel="stylesheet" href="/_theme/tokens.css" />
      </head>
      <body>
        <a class="skip-link" href="#main">
          Skip to content
        </a>
        <header class="site-header">
          <div class="wrap header-inner">
            <a class="brand" href="/">
              {logo ? <img src={logo.url} alt="" width={32} height={32} /> : null}
              <span>{siteTitle}</span>
            </a>
            <nav class="site-nav" aria-label="Main">
              {items.map((i) => (
                <a key={i.url} href={i.url} aria-current={ctx.path === i.url ? "page" : undefined}>
                  {i.label}
                </a>
              ))}
            </nav>
          </div>
        </header>
        <main id="main">{children}</main>
        <Slot name="footer" />
        <footer class="site-footer">
          <div class="wrap footer-inner">
            <div>
              <p class="footer-title">{siteTitle}</p>
              {tagline ? <p class="footer-tagline">{tagline}</p> : null}
            </div>
            <nav aria-label="Footer">
              {items.map((i) => (
                <a key={i.url} href={i.url}>
                  {i.label}
                </a>
              ))}
            </nav>
          </div>
          <div class="wrap footer-legal">
            © {since && since !== year ? `${since}–${year}` : year} {siteTitle}
          </div>
        </footer>
      </body>
    </html>
  );
}
