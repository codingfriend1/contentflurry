import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, readEnv } from "@contentflurry/core";
import { createSite } from "@contentflurry/server";
import { describe, expect, it } from "vitest";
import { exportSite } from "../src/export.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const log = createLogger({ sink: () => {} });
const owner = { id: "o", kind: "user", name: "Owner", role: "owner" } as const;

describe("contentflurry export", () => {
  it("writes pages, assets, redirects and headers as plain files", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-export-")) });
    const { broker } = await createSite(fixture, env, log);
    broker.publish(
      owner,
      broker.createDraft(owner, "page", { title: "About us", slug: "about" }).id,
    );
    broker.publish(
      owner,
      broker.createDraft(owner, "post", { title: "First post", slug: "first" }).id,
    );
    broker.createDraft(owner, "post", { title: "Not published yet", slug: "draft" });
    const out = mkdtempSync(join(tmpdir(), "cf-export-out-"));

    const report = await exportSite(fixture, out, "https://docs.example.com", env, log);

    expect(report.pages).toBeGreaterThanOrEqual(3);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("First post");
    expect(readFileSync(join(out, "about.html"), "utf8")).toContain("About us");
    expect(existsSync(join(out, "_theme", "styles.css"))).toBe(true);
    expect(readFileSync(join(out, "sitemap.xml"), "utf8")).toContain(
      "https://docs.example.com/about",
    );
    expect(existsSync(join(out, "404.html"))).toBe(true);
    expect(readFileSync(join(out, "_headers"), "utf8")).toContain("Content-Security-Policy");
    expect(existsSync(join(out, "_redirects"))).toBe(true);
    const htaccess = readFileSync(join(out, ".htaccess"), "utf8");
    expect(htaccess).toContain("ErrorDocument 404 /404.html");
    expect(htaccess).toContain('Header always set Content-Security-Policy "');
    expect(htaccess).toContain("RewriteRule ^(.+?)/?$ $1.html [L]");
    // Drafts and server-only pages stay out.
    expect(existsSync(join(out, "blog", "draft"))).toBe(false);
    expect(existsSync(join(out, "admin"))).toBe(false);
  });

  it("refuses an address that isn't http or https", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-export-")) });
    await expect(
      exportSite(fixture, mkdtempSync(join(tmpdir(), "x-")), "ftp://x", env, log),
    ).rejects.toThrow(/CF-CLI002|isn't a web address/);
  });
});
