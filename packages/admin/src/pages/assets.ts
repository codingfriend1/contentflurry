import { readFileSync } from "node:fs";
import type { Hono } from "hono";
import { passkeyJs } from "../passkey-js.ts";
import { adminCss } from "../styles.ts";

// Built by scripts/build-editor.ts and committed, so the admin needs no build step to run.
const built = (name: string) =>
  readFileSync(new URL(`../../assets/${name}`, import.meta.url), "utf8");
const assets = {
  "admin.css": adminCss,
  "editor.js": built("editor.js"),
  "admin.js": built("admin.js"),
  "passkey.js": passkeyJs,
};

/** The admin's own styles and scripts. */
export function assetRoutes(app: Hono): void {
  for (const [name, text] of Object.entries(assets))
    app.get(`/admin/${name}`, (c) =>
      c.body(text, 200, {
        "Content-Type": `text/${name.endsWith(".css") ? "css" : "javascript"}; charset=utf-8`,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      }),
    );
}
