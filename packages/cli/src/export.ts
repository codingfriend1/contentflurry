import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import type { Env } from "@contentflurry/core";
import { ContentFlurryError, type Logger } from "@contentflurry/core";
import { createSite, publicHeaders } from "@contentflurry/server";

export interface ExportReport {
  pages: number;
  files: number;
  redirects: number;
  outDir: string;
}

// Server-only addresses that have no place in a folder of plain files.
const skip = /^\/(admin|_preview|_p|_cf|search)(\/|$|\?)/;

/** What every export has, so the next one can tell a folder is its own to replace. */
const always = ["404.html", "_redirects", "_headers", ".htaccess"];

/**
 * Write a site as plain files any static host can serve (Cloudflare Pages, Netlify, GitHub Pages,
 * a plain web server). Pages are found from the sitemap and by following links from the home
 * page; theme files, fonts and images are copied as pages use them. Redirects (old addresses)
 * go to `_redirects` and security headers to `_headers`, which many static hosts read, and both
 * to `.htaccess` for Apache and LiteSpeed hosts.
 */
export async function exportSite(
  siteDir: string,
  outDir: string,
  publicUrl: string,
  env: Env,
  log: Logger,
): Promise<ExportReport> {
  if (!URL.canParse(publicUrl) || !/^https?:$/.test(new URL(publicUrl).protocol)) {
    throw new ContentFlurryError("CF-CLI002", { url: publicUrl });
  }
  const base = new URL(publicUrl).origin;
  const out = resolve(outDir);
  // `--out .` would otherwise empty the site's own folder.
  if (existsSync(out) && readdirSync(out).length && !always.every((f) => existsSync(join(out, f))))
    throw new ContentFlurryError("CF-CLI007", { dir: out });
  const site = await createSite(siteDir, env, log, { staticSite: true, noErrorLog: true });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Filled in at the end. They're here from the start in case this one is stopped halfway.
  for (const name of always) writeFileSync(join(out, name), "");

  const seen = new Set<string>();
  const queue = ["/", "/sitemap.xml", "/robots.txt", "/feed.xml", "/llms.txt"];
  const redirects = new Map<string, string>();
  let pages = 0;
  let files = 0;
  const partScripts = new Set<string>();

  const enqueue = (ref: string) => {
    let url: URL;
    let path: string;
    try {
      url = new URL(ref.replaceAll("&amp;", "&"), base);
      path = decodeURI(url.pathname);
    } catch {
      return;
    }
    if (url.origin !== base) return;
    // Styles and fonts carry a version, so browsers don't keep old ones. The file is the same.
    if (url.search && !path.startsWith("/_theme/")) return;
    if (skip.test(path) || seen.has(path)) return;
    queue.push(path);
  };

  // Pages are written as `about.html`, which static hosts (Cloudflare Pages, Netlify) serve at
  // `/about`, the same address the site uses; `about/index.html` would be served at `/about/`.
  const fileFor = (path: string, html: boolean) => {
    const clean = path.replace(/\/+$/, "") || "/";
    if (!html) return join(out, clean);
    return clean === "/" ? join(out, "index.html") : join(out, `${clean}.html`);
  };

  while (queue.length) {
    const path = queue.shift() as string;
    if (seen.has(path)) continue;
    seen.add(path);
    const res = await site.app.request(new Request(`${base}${encodeURI(path)}`));
    if (res.status >= 300 && res.status < 400) {
      const to = res.headers.get("location");
      if (to) {
        const target = new URL(to, base);
        redirects.set(path, target.origin === base ? target.pathname + target.search : target.href);
        if (target.origin === base) enqueue(target.pathname);
      }
      continue;
    }
    if (res.status !== 200) {
      log.warn("Export skipped a page that didn't load", { path, status: res.status });
      continue;
    }
    const type = res.headers.get("content-type") ?? "";
    const isHtml = type.includes("text/html");
    const body = new Uint8Array(await res.arrayBuffer());
    const file = fileFor(path, isHtml && !path.endsWith(".html"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    const part = isHtml && path.startsWith("/_interactive/");
    // These rules cover every file, so they have to name what the interactive parts run. With no
    // admin or sign-in here, there's nothing their scripts could reach.
    if (part)
      partScripts.add(
        /'sha256-[^']+'/.exec(res.headers.get("content-security-policy") ?? "")?.[0] ?? "",
      );
    if (isHtml && !part) pages++;
    else files++;
    if (isHtml || type.includes("css") || type.includes("xml")) {
      const text = new TextDecoder().decode(body);
      for (const m of text.matchAll(/\s(?:href|src)="([^"]+)"/g)) enqueue(m[1] as string);
      for (const m of text.matchAll(/\ssrcset="([^"]+)"/g))
        for (const part of (m[1] as string).split(",")) enqueue(part.trim().split(/\s+/)[0] ?? "");
      for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) enqueue(m[1] as string);
      for (const m of text.matchAll(/<loc>([^<]+)<\/loc>/g)) enqueue(m[1] as string);
    }
  }

  const headers = {
    ...publicHeaders,
    "Content-Security-Policy": (publicHeaders["Content-Security-Policy"] as string).replace(
      "script-src ",
      () => `script-src ${[...partScripts, ""].join(" ")}`,
    ),
  };

  // The not-found page, which static hosts serve for unknown addresses.
  const missing = await site.app.request(new Request(`${base}/__contentflurry_not_found__`));
  writeFileSync(join(out, "404.html"), new Uint8Array(await missing.arrayBuffer()));

  // Old addresses the site redirects (imports keep every old WordPress link working).
  const owner = site.broker.principal(ownerPrincipal);
  for (const r of site.broker.redirects.find(owner))
    if (!redirects.has(r.from)) redirects.set(r.from, r.to);
  const lines = [...redirects].map(([from, to]) => `${encodeURI(from)} ${to} 301`);
  writeFileSync(join(out, "_redirects"), lines.length ? `${lines.join("\n")}\n` : "");
  writeFileSync(
    join(out, "_headers"),
    `/*\n${Object.entries(headers)
      .map(([k, v]) => `  ${k}: ${v}`)
      .join("\n")}\n/_theme/fonts/*\n  Access-Control-Allow-Origin: *\n`,
  );
  // The same rules for Apache and LiteSpeed hosts (Hostinger, most shared hosting), which read
  // .htaccess instead of _redirects and _headers.
  const quote = (v: string) => `"${v.replace(/["\\]/g, "")}"`;
  writeFileSync(
    join(out, ".htaccess"),
    [
      "Options -Indexes",
      "ErrorDocument 404 /404.html",
      "RewriteEngine On",
      "RewriteCond %{HTTPS} off",
      "RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]",
      ...[...redirects].map(([from, to]) => `Redirect 301 ${quote(encodeURI(from))} ${quote(to)}`),
      "# Pages are saved as name.html but linked without the extension.",
      "RewriteCond %{REQUEST_FILENAME} !-f",
      "RewriteCond %{REQUEST_FILENAME}.html -f",
      "RewriteRule ^(.+?)/?$ $1.html [L]",
      "<IfModule mod_headers.c>",
      ...Object.entries(headers).map(([k, v]) => `  Header always set ${k} ${quote(v)}`),
      '  <FilesMatch "\\.woff2$">',
      '    Header set Access-Control-Allow-Origin "*"',
      "  </FilesMatch>",
      "</IfModule>",
      "",
    ].join("\n"),
  );
  return { pages, files, redirects: redirects.size, outDir: out };
}
