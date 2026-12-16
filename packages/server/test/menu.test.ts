import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger, readEnv } from "@contentflurry/core";
import { expect, it } from "vitest";
import { createSite } from "../src/index.ts";

it.each(["editorial", "starter"])(
  "the %s theme shows the main menu with dropdowns that work without scripts",
  async (theme) => {
    const dir = mkdtempSync(join(tmpdir(), "cf-menu-"));
    writeFileSync(
      join(dir, "contentflurry.config.ts"),
      `export default { theme: "@contentflurry/theme-${theme}" };\n`,
    );
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
    const { app, broker } = await createSite(dir, env, createLogger({ sink: () => {} }));
    const owner = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] } as const;
    const nav = broker.createDraft(owner, "navigation", {
      name: "Main menu",
      slug: "main",
      items: [
        {
          label: "Articles",
          children: [{ label: "Grace", url: "/tag/grace" }, { label: "<b>x</b>" }],
        },
        { label: "About", url: "/about" },
        { label: "Broken" },
      ],
    });
    broker.publish(owner, nav.id);
    const html = await (await app.request("/")).text();
    const header = html.slice(html.indexOf('<nav class="site-nav"'), html.indexOf("</nav>"));
    expect(header).toContain(
      '<details><summary>Articles</summary><ul><li><a href="/tag/grace">Grace</a></li></ul></details>',
    );
    expect(header).toContain('<a href="/about">About</a>');
    expect(header).not.toContain("Broken");
    expect(header).not.toContain("<b>");
  },
);
