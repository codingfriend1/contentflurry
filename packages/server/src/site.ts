import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { mountAdmin } from "@contentflurry/admin";
import {
  Broker,
  checkToken,
  type Env,
  ensureSecret,
  type Logger,
  loadConfig,
  openDatabase,
} from "@contentflurry/core";
import { loadTheme, Renderer } from "@contentflurry/render";
import { Hono } from "hono";

const require = createRequire(import.meta.url);

export interface Site {
  app: Hono;
  broker: Broker;
  renderer: Renderer;
  secret: string;
  dataDir: string;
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

/** The agent identity Claude acts as from the desktop app; the owner manages its permissions in the admin. */
export const desktopAgentId = "agent:claude-desktop";

export async function createSite(siteDir: string, env: Env, log: Logger): Promise<Site> {
  const config = await loadConfig(siteDir);
  const dataDir = resolve(siteDir, env.dataDir);
  mkdirSync(dataDir, { recursive: true });
  const broker = new Broker({
    db: openDatabase(join(dataDir, "site.db")),
    types: config.types,
    defaultLocale: config.site.defaultLocale,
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
  mountAdmin(app, { broker, secret, agentId: desktopAgentId });
  app.get("/_theme/styles.css", (c) =>
    c.body(renderer.css, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
    }),
  );
  app.get("*", async (c) => {
    const result = await renderer.render(new URL(c.req.url).pathname);
    if (result.location) return c.redirect(result.location, result.status as 301);
    return c.body(result.html ?? "", result.status as 200, {
      ...publicHeaders,
      "Content-Type": "text/html; charset=utf-8",
    });
  });
  return { app, broker, renderer, secret, dataDir };
}
