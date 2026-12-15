import {
  type DocData,
  type DocumentProps,
  type RenderContext,
  Slot,
} from "@contentflurry/theme-sdk";

interface NavItem {
  label: string;
  url?: string;
  children?: NavItem[];
}

function navItems(raw: unknown, depth = 0): NavItem[] {
  if (!Array.isArray(raw) || depth > 1) return [];
  return raw.flatMap((i: Partial<NavItem>) => {
    if (typeof i?.label !== "string") return [];
    const children = navItems(i.children, depth + 1);
    const item: NavItem = { label: i.label };
    if (typeof i.url === "string") item.url = i.url;
    if (children.length) item.children = children;
    return item.url || item.children ? [item] : [];
  });
}

/** The `main` navigation menu if there is one, else the site's pages. */
function menu(ctx: RenderContext): NavItem[] {
  const nav = ctx.bySlug("navigation", "main");
  if (nav && Array.isArray(nav.data.items)) return navItems(nav.data.items);
  return ctx
    .query("page", { limit: 8 })
    .filter((p: DocData) => p.url)
    .map((p) => ({ label: String(p.data.title), url: p.url as string }));
}

/** A dropdown is a <details>: it opens with a click or the keyboard and needs no script. */
function NavEntry({ item, path }: { item: NavItem; path: string }) {
  if (item.children) {
    return (
      <li class="has-sub">
        <details>
          <summary>{item.label}</summary>
          <ul>
            {item.url ? (
              <li>
                <a href={item.url}>{item.label}</a>
              </li>
            ) : null}
            {item.children.map((c) => (
              <NavEntry key={`${c.label}${c.url}`} item={c} path={path} />
            ))}
          </ul>
        </details>
      </li>
    );
  }
  return (
    <li>
      <a href={item.url ?? "/"} aria-current={path === item.url ? "page" : undefined}>
        {item.label}
      </a>
    </li>
  );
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
  const footer = new Set(
    Array.isArray(ctx.options.footerShows)
      ? ctx.options.footerShows
      : ["tagline", "menu", "copyright"],
  );
  const note = typeof ctx.options.footerNote === "string" ? ctx.options.footerNote.trim() : "";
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
      {/* The owner's layout options (theme.json) become classes, so styles.css can follow them. */}
      <body
        class={
          [
            ctx.options.darkToo === true ? "opt-dark-too" : "",
            ctx.options.header === "centered" ? "opt-header-centered" : "",
            ctx.options.stickyHeader === false ? "opt-header-static" : "",
            ctx.options.showReadingTime === false ? "opt-no-reading-time" : "",
            ctx.options.articleWidth === "wide" ? "opt-article-wide" : "",
          ]
            .filter(Boolean)
            .join(" ") || undefined
        }
      >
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
              <ul>
                {items.map((i) => (
                  <NavEntry key={`${i.label}${i.url}`} item={i} path={ctx.path} />
                ))}
                {ctx.member ? (
                  <li>
                    <a href="/account">{ctx.member === "member" ? "Your account" : "Sign in"}</a>
                  </li>
                ) : null}
                {/* On phones, a link takes the place of the search box. */}
                {ctx.static ? null : (
                  <li class="search-link">
                    <a href="/search">Search</a>
                  </li>
                )}
              </ul>
              {/* An exported site has no server to search with. */}
              {ctx.static ? null : (
                <search>
                  <form class="nav-search" method="get" action="/search">
                    <label class="visually-hidden" for="nav-q">
                      Search articles
                    </label>
                    <input id="nav-q" type="search" name="q" placeholder="Search articles" />
                  </form>
                </search>
              )}
            </nav>
          </div>
        </header>
        <Slot name="top" />
        <main id="main">{children}</main>
        <Slot name="footer" />
        <footer class="site-footer">
          <div class="wrap footer-inner">
            <div>
              <p class="footer-title">{siteTitle}</p>
              {tagline && footer.has("tagline") ? <p class="footer-tagline">{tagline}</p> : null}
            </div>
            {footer.has("menu") ? (
              <nav aria-label="Footer">
                {items
                  .filter((i) => i.url)
                  .map((i) => (
                    <a key={i.url} href={i.url ?? "/"}>
                      {i.label}
                    </a>
                  ))}
              </nav>
            ) : null}
          </div>
          {note ? (
            <div class="wrap footer-note">
              {note.split(/\n+/).map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          ) : null}
          {footer.has("copyright") ? (
            <div class="wrap footer-legal">
              © {since && since !== year ? `${since}–${year}` : year} {siteTitle}
            </div>
          ) : null}
        </footer>
      </body>
    </html>
  );
}
