import { readFile } from "node:fs/promises";
import { type Principal, pdfType } from "@contentflurry/core";
import type { PluginHost } from "@contentflurry/plugins";
import { checkToken } from "@contentflurry/security";
import { Hono } from "hono";
import { etag } from "hono/etag";
import type { Answering } from "../middleware/answers.ts";

const mediaPrincipal: Principal = {
  id: "system:media",
  kind: "system",
  name: "Image server",
  permissions: [{ can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true }],
};

/** The theme's styles, fonts and scripts, what plugins' interactive parts need, and images. */
export function siteFiles(
  site: Answering & {
    plugins: PluginHost;
    /** The owner's design settings, as CSS. */
    design: () => string;
  },
): Hono {
  const app = new Hono();
  const { broker, renderer, secret, who, plugins } = site;
  // Browsers ask again before each use, and a fingerprint lets the site answer "unchanged" in a few bytes.
  app.use("/_theme/styles.css", etag());
  app.use("/_theme/tokens.css", etag());
  app.get("/_theme/styles.css", (c) =>
    // Pages name the styles with their fingerprint, so that address never changes and can be kept.
    c.body(
      renderer.theme.css,
      200,
      c.req.query("v") === renderer.theme.cssVersion
        ? {
            "Content-Type": "text/css; charset=utf-8",
            "Cache-Control": "public, max-age=31536000, immutable",
          }
        : {
            "Content-Type": "text/css; charset=utf-8",
            "Cache-Control": "no-cache",
          },
    ),
  );
  // The owner's design settings, as CSS variables that override the theme's defaults.
  app.get("/_theme/tokens.css", (c) =>
    c.body(site.design(), 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
    }),
  );
  app.get("/_interactive/:name", (c) => {
    const name = c.req.param("name");
    const file = renderer.theme.interactiveFile(name) ?? plugins.interactiveFile(name);
    if (!file) return c.notFound();
    return c.body(file.body, 200, {
      "Content-Type": file.type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...file.headers,
    });
  });
  app.get("/_theme/fonts/:name", (c) => {
    const name = c.req.param("name");
    const font = renderer.theme.font(name);
    if (!font) return c.notFound();
    // Pages and styles name each font with its fingerprint, so that address never changes.
    const current = c.req.query("v") === renderer.theme.fontVersion(name);
    return c.body(new Uint8Array(font), 200, {
      "Content-Type": "font/woff2",
      // Interactive parts count as another website, and browsers ask for this for fonts.
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": current ? "public, max-age=31536000, immutable" : "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/media/:id/:name", async (c) => {
    const id = c.req.param("id");
    const open = broker.images.isPublic(id);
    const groups = open ? false : who.groups(c);
    if (!open && !(groups && broker.images.isForMembers(id, groups))) {
      const person = who.team(c);
      const allowed =
        (person && broker.may(person, "see", "images")) ||
        checkToken(secret, "media", id, c.req.query("pass") ?? "");
      // The same answer as an image that doesn't exist, so an address can't be tested.
      if (!allowed) {
        c.header("Cache-Control", "no-store");
        return c.notFound();
      }
    }
    let file: { path: string; mime: string; filename: string };
    try {
      file = broker.images.file(mediaPrincipal, c.req.param("id"));
    } catch {
      return c.notFound();
    }
    const name = c.req.param("name");
    const sized = /^w(\d{2,4})\.webp$/.exec(name);
    const sizedPath = sized
      ? broker.images.sizeFile(mediaPrincipal, c.req.param("id"), Number(sized[1]))
      : null;
    if (file.filename !== name && !sizedPath) return c.notFound();
    return c.body(await readFile(sizedPath ?? file.path), 200, {
      "Content-Type": sizedPath ? "image/webp" : file.mime,
      // A media id always names the same bytes, so browsers may keep it forever. Shared caches ask
      // again after an hour, so one taken off the site doesn't stay there.
      "Cache-Control": open
        ? "public, max-age=31536000, s-maxage=3600, immutable"
        : "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // A browser's PDF viewer doesn't open in a sandbox. It keeps a PDF's own scripts apart from the
      // site, and `nosniff` keeps the file from being read as a page.
      "Content-Security-Policy":
        file.mime === pdfType ? "frame-ancestors 'self'" : "default-src 'none'; sandbox",
    });
  });
  return app;
}
