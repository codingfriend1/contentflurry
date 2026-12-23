import type { MiddlewareHandler } from "hono";

/**
 * The site's name with or without "www." gets a copy of every page from many hosts, which search
 * engines count twice. Only that one other name is sent on: a host may reach the site by a
 * name of its own, and sending that away would leave nobody able to reach it.
 */
export function oneAddress(publicUrl: string | undefined): MiddlewareHandler {
  const home = publicUrl ? new URL(publicUrl) : null;
  const twin = home
    ? home.hostname.startsWith("www.")
      ? home.hostname.slice(4)
      : `www.${home.hostname}`
    : null;
  return async (c, next) => {
    const at = new URL(c.req.url);
    if (!home || at.hostname !== twin || !["GET", "HEAD"].includes(c.req.method)) return next();
    c.header("Cache-Control", "public, max-age=3600");
    return c.redirect(`${home.origin}${at.pathname}${at.search}`, 301);
  };
}

/**
 * A site with an https address tells browsers to use only https with it for a year, so a first visit
 * or a network in the middle can't switch it to plain http. Its other names, such as its subdomains,
 * are left to their owner, since some may not have https.
 */
export function httpsOnly(publicUrl: string | undefined): MiddlewareHandler {
  const https = publicUrl?.startsWith("https:") ?? false;
  return async (c, next) => {
    await next();
    if (https) c.header("Strict-Transport-Security", "max-age=31536000");
  };
}

/** Nothing on the way may keep an answer that isn't made for everyone. */
export function keepNothingPrivate(): MiddlewareHandler {
  // Where a temporary redirect goes can depend on who asks, such as from /account to signing in. Some
  // hosts keep one that doesn't say otherwise and give it to the next visitor, signed in or not.
  return async (c, next) => {
    await next();
    if ([302, 303, 307].includes(c.res.status) && !c.res.headers.has("Cache-Control"))
      c.header("Cache-Control", "no-store");
    // Some networks in front of a site keep whatever doesn't say otherwise, even the admin. Only what
    // was made for everyone may be kept.
    if (
      !c.res.headers.has("Cloudflare-CDN-Cache-Control") &&
      !c.res.headers.get("Cache-Control")?.startsWith("public")
    )
      c.header("CDN-Cache-Control", "no-store");
  };
}
