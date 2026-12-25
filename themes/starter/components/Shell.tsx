import { type DocumentProps, type MenuItem, mainMenu, Slot } from "@contentflurry/theme-sdk";

/** A dropdown is a <details>: it opens with a click or the keyboard and needs no script. */
function MenuEntry({ item, path }: { item: MenuItem; path: string | null }) {
  const link = item.url ? (
    <a href={item.url} aria-current={path === item.url ? "page" : undefined}>
      {item.label}
    </a>
  ) : null;
  if (!item.children) return <li>{link}</li>;
  return (
    <li>
      <details>
        <summary>{item.label}</summary>
        <ul>
          {link ? <li>{link}</li> : null}
          {item.children.map((c) => (
            <MenuEntry key={`${c.label}${c.url}`} item={c} path={path} />
          ))}
        </ul>
      </details>
    </li>
  );
}

export async function Shell({
  title,
  children,
  branding,
  options,
  content,
  user,
  path,
  locale,
  now,
  static: isStatic,
}: DocumentProps) {
  const siteTitle = branding.title ?? "My site";
  const tagline = branding.tagline;
  const logo = await content.media.get(branding.logo);
  return (
    <html lang={locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <link rel="stylesheet" href="/_theme/styles.css" />
        <link rel="stylesheet" href="/_theme/tokens.css" />
      </head>
      {/* The owner's options (theme.json) become classes, so styles.css can follow them. */}
      <body
        class={
          [
            options.darkToo === true ? "opt-dark-too" : "",
            options.showSummaries === false ? "opt-no-summaries" : "",
            options.showDates === false ? "opt-no-dates" : "",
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
              {logo ? <img src={logo.url} alt="" width={36} height={36} /> : null}
              {siteTitle}
            </a>
            {tagline ? <p class="tagline">{tagline}</p> : null}
            <nav class="site-nav" aria-label="Main">
              <ul>
                {(await mainMenu()).map((i) => (
                  <MenuEntry key={`${i.label}${i.url}`} item={i} path={path} />
                ))}
                {/* An exported site has no server to search with. */}
                {isStatic ? null : (
                  <li>
                    <a href="/search">Search</a>
                  </li>
                )}
                {user.isSignedIn !== null ? (
                  <li>
                    <a href="/account">{user.isSignedIn ? "Your account" : "Sign in"}</a>
                  </li>
                ) : null}
              </ul>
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
            © {now.slice(0, 4)} {siteTitle}
          </div>
        </footer>
      </body>
    </html>
  );
}
