import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, readEnv } from "@contentflurry/core";
import { createSite } from "@contentflurry/server";
import { describe, expect, it } from "vitest";
import { exportSite } from "../src/export.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const log = createLogger({ sink: () => {} });
const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;

describe("contentflurry export", () => {
  it("writes pages, assets, redirects and headers as plain files", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-export-")) });
    const { broker } = await createSite(fixture, env, log);
    broker.publish(
      owner,
      broker.createDraft(owner, "pages", { title: "About us", slug: "about" }).id,
    );
    broker.publish(
      owner,
      broker.createDraft(owner, "posts", { title: "First post", slug: "first" }).id,
    );
    broker.createDraft(owner, "posts", { title: "Not published yet", slug: "draft" });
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
    expect(existsSync(join(out, "manager"))).toBe(false);
  });

  it("never empties a folder that isn't an earlier export", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-export-")) });
    const out = mkdtempSync(join(tmpdir(), "cf-export-out-"));
    const run = () => exportSite(fixture, out, "https://docs.example.com", env, log);
    writeFileSync(join(out, "novel.txt"), "Chapter one");
    await expect(run()).rejects.toThrow(expect.objectContaining({ code: "CF-CLI007" }));
    expect(readFileSync(join(out, "novel.txt"), "utf8")).toBe("Chapter one");

    const next = join(out, "site");
    const again = () => exportSite(fixture, next, "https://docs.example.com", env, log);
    await again();
    writeFileSync(join(next, "old.html"), "");
    await again();
    expect(existsSync(join(next, "old.html"))).toBe(false);
  });

  it("keeps a theme's interactive parts working", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-export-site-"));
    const theme = join(dir, "theme");
    mkdirSync(join(theme, "interactive"), { recursive: true });
    const files = {
      "contentflurry.config.ts": 'export default { theme: "./theme", plugins: [] };',
      "theme/index.tsx": `import { defineTheme, Interactive } from "@contentflurry/theme-sdk";
export default defineTheme({
  Document: ({ children }) => <html><head></head><body>{children}</body></html>,
  layouts: { home: () => <Interactive part="clock" title="Clock" />, notFound: () => <p>No</p> },
});`,
      "theme/interactive/clock.tsx": "export default () => <p>{new Date().getHours()}</p>;",
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-export-")) });
    const out = mkdtempSync(join(tmpdir(), "cf-export-out-"));
    const report = await exportSite(dir, out, "https://docs.example.com", env, log);

    const at = /src="(\/_interactive\/[^"]+)"/.exec(readFileSync(join(out, "index.html"), "utf8"));
    const part = readFileSync(join(out, at?.[1] ?? ""), "utf8");
    const script = /<script>([\s\S]*)<\/script>/.exec(part)?.[1] ?? "";
    const hash = createHash("sha256").update(script).digest("base64");
    expect(readFileSync(join(out, "_headers"), "utf8")).toContain(`'sha256-${hash}'`);
    expect(readFileSync(join(out, ".htaccess"), "utf8")).toContain(`'sha256-${hash}'`);
    expect(existsSync(join(out, /\/_interactive\/styles[^"]+/.exec(part)?.[0] ?? "x"))).toBe(true);
    expect(report.pages).toBe(1);
  });

  it("gives styles and fonts an address that changes when they do", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-export-site-"));
    mkdirSync(join(dir, "theme", "fonts"), { recursive: true });
    writeFileSync(
      join(dir, "contentflurry.config.ts"),
      'export default { theme: "./theme", plugins: [] };',
    );
    writeFileSync(
      join(dir, "theme", "index.tsx"),
      `import { defineTheme } from "@contentflurry/theme-sdk";
export default defineTheme({
  Document: ({ children }) => <html><head><link rel="stylesheet" href="/_theme/styles.css" /></head><body>{children}</body></html>,
  layouts: { home: () => <p>Hi</p>, notFound: () => <p>No</p> },
});`,
    );
    writeFileSync(join(dir, "theme", "fonts", "own.woff2"), "a font");
    const exported = async (color: string) => {
      writeFileSync(
        join(dir, "theme", "styles.css"),
        `@font-face { font-family: Own; src: url("/_theme/fonts/own.woff2"); } p { color: ${color}; }`,
      );
      const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-export-")) });
      const out = mkdtempSync(join(tmpdir(), "cf-export-out-"));
      await exportSite(dir, out, "https://docs.example.com", env, log);
      expect(readFileSync(join(out, "_theme", "styles.css"), "utf8")).toContain(color);
      expect(readFileSync(join(out, "_theme", "fonts", "own.woff2"), "utf8")).toBe("a font");
      const address = (page: string) =>
        /\/_theme\/styles\.css\?v=[\w-]+/.exec(readFileSync(join(out, page), "utf8"))?.[0];
      expect(address("404.html")).toBe(address("index.html"));
      return address("index.html");
    };
    const red = await exported("red");
    expect(red).toBeTruthy();
    expect(await exported("blue")).not.toBe(red);
  });

  it("refuses an address that isn't http or https", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-export-")) });
    await expect(
      exportSite(fixture, mkdtempSync(join(tmpdir(), "x-")), "ftp://x", env, log),
    ).rejects.toThrow(/CF-CLI002|isn't a web address/);
  });
});
