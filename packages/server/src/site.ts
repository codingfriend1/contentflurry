import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { mountAdmin } from "@contentflurry/admin";
import {
  Broker,
  checkToken,
  designCss,
  type Env,
  ensureSecret,
  type Logger,
  loadConfig,
  openDatabase,
  type Principal,
} from "@contentflurry/core";
import { type LoadedPlugin, loadPlugin, PluginHost, pluginTypes } from "@contentflurry/plugins";
import { loadTheme, Renderer } from "@contentflurry/render";
import { Hono } from "hono";

const require = createRequire(import.meta.url);

export interface Site {
  app: Hono;
  broker: Broker;
  renderer: Renderer;
  secret: string;
  dataDir: string;
  plugins: PluginHost;
}

// No third-party requests by default (invariant 10); themes can widen this later through their manifest.
const publicHeaders: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' https: data:; media-src 'self' https:; frame-src https:; object-src 'none'; base-uri 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

export function themeDir(siteDir: string, theme: string): string {
  if (theme.startsWith(".") || theme.startsWith("/")) return resolve(siteDir, theme);
  return dirname(require.resolve(`${theme}/package.json`));
}

const designPrincipal: Principal = {
  id: "system:design",
  kind: "system",
  name: "Design settings",
  grants: ["content:read:design"],
};

const mediaPrincipal: Principal = {
  id: "system:media",
  kind: "system",
  name: "Image server",
  grants: ["media:read"],
};

/** The agent identity Claude acts as from the desktop app; the owner manages its permissions in the admin. */
export const desktopAgentId = "agent:claude-desktop";

export async function createSite(siteDir: string, env: Env, log: Logger): Promise<Site> {
  const config = await loadConfig(siteDir);
  const dataDir = resolve(siteDir, env.dataDir);
  mkdirSync(dataDir, { recursive: true });
  // A plugin that won't load is reported and skipped; the site still starts (invariant 8).
  const loaded: LoadedPlugin[] = [];
  const pluginErrors: string[] = [];
  for (const entry of config.plugins) {
    try {
      loaded.push(await loadPlugin(resolve(siteDir, entry)));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pluginErrors.push(message);
      log.error("Plugin not loaded", { plugin: entry, error: message });
    }
  }
  const broker = new Broker({
    db: openDatabase(join(dataDir, "site.db")),
    types: { ...pluginTypes(loaded), ...config.types },
    defaultLocale: config.site.defaultLocale,
    mediaDir: join(dataDir, "media"),
  });
  const renderer = new Renderer({ broker, theme: loadTheme(themeDir(siteDir, config.theme)), log });

  const secret = ensureSecret(dataDir, env.secret);
  const app = new Hono();
  app.get("/_preview/:id", async (c) => {
    const id = c.req.param("id");
    if (!checkToken(secret, "preview", id, c.req.query("token") ?? "")) {
      return c.text("This preview link has expired or is not valid. Ask for a new one.", 403);
    }
    const result = await renderer.renderPreview(id);
    return c.body(result.html ?? "", result.status as 200, {
      ...publicHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // Drafts must never be indexed or shared onward.
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    });
  });
  const plugins = new PluginHost({ broker, plugins: loaded, log });
  mountAdmin(app, { broker, secret, agentId: desktopAgentId, plugins, pluginErrors });
  app.get("/_theme/styles.css", (c) =>
    c.body(renderer.css, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
    }),
  );
  // The owner's design settings, as CSS variables that override the theme's defaults.
  app.get("/_theme/tokens.css", (c) => {
    const design = broker.query(designPrincipal, "design", { limit: 1 })[0];
    return c.body(designCss(design?.data), 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
    });
  });
  app.get("/_theme/fonts/:name", (c) => {
    const font = renderer.font(c.req.param("name"));
    if (!font) return c.notFound();
    return c.body(new Uint8Array(font), 200, {
      "Content-Type": "font/woff2",
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/media/:id/:name", async (c) => {
    let file: { path: string; mime: string; filename: string };
    try {
      file = broker.mediaFile(mediaPrincipal, c.req.param("id"));
    } catch {
      return c.notFound();
    }
    if (file.filename !== c.req.param("name")) return c.notFound();
    return c.body(await readFile(file.path), 200, {
      "Content-Type": file.mime,
      // A media id always names the same bytes, so browsers may keep it forever.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
  });
  app.get("*", async (c) => {
    const result = await renderer.render(new URL(c.req.url).pathname);
    if (result.location) return c.redirect(result.location, result.status as 301);
    return c.body(result.html ?? "", result.status as 200, {
      ...publicHeaders,
      "Content-Type": "text/html; charset=utf-8",
    });
  });
  return { app, broker, renderer, secret, dataDir, plugins };
}
