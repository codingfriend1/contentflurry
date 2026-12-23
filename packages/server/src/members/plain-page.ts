import type { Context } from "hono";
import { html } from "hono/html";

export type Html = ReturnType<typeof html>;

/**
 * A page that core draws and not the theme: where members sign in, and where people subscribe. It has
 * the site's own colors and fonts, loads nothing from elsewhere, and is never kept.
 */
export function plainPage(
  c: Context,
  page: {
    siteName: string;
    title: string;
    body: Html | Html[];
    /** Where its styles are. */
    css: string;
    script?: Html | undefined;
    status?: number | undefined;
    wide?: boolean | undefined;
  },
) {
  return c.html(
    html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${page.title} · ${page.siteName}</title>
    <link rel="stylesheet" href="${page.css}" />
    ${page.script ?? ""}
  </head>
  <body>
    <header class="top"><a href="/">${page.siteName}</a></header>
    <main class="${page.wide ? "wide" : ""}">${page.body}</main>
  </body>
</html>`,
    (page.status ?? 200) as 200,
    {
      "Content-Security-Policy":
        "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Cache-Control": "no-store",
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  );
}

/** Its styles, at the address `css` gave. */
export const plainStyles = (c: Context, css: string) =>
  c.body(css, 200, {
    "Content-Type": "text/css; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });

/** Whether a form was sent from this site. A browser always says where one came from. */
export function fromHere(c: Context): boolean {
  const origin = c.req.header("origin");
  const host = c.req.header("host") ?? new URL(c.req.url).host;
  return Boolean(origin && URL.canParse(origin) && new URL(origin).host === host);
}
