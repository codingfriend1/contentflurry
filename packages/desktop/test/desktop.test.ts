import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { startDesktop } from "../src/index.ts";

describe("desktop extension start-up", () => {
  it("creates a site folder, serves it, and lets Claude draft a post it can preview", async () => {
    const siteDir = join(mkdtempSync(join(tmpdir(), "cf-desktop-")), "My Site");
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const app = await startDesktop(
      {
        CONTENTFLURRY_SITE_DIR: siteDir,
        CONTENTFLURRY_PORT: "4600",
        CONTENTFLURRY_LOG_LEVEL: "error",
      },
      serverSide,
    );
    try {
      expect(readFileSync(join(siteDir, "contentflurry.config.ts"), "utf8")).toContain(
        "export default",
      );
      expect((await fetch(`${app.siteUrl}/`)).status).toBe(200);

      const client = new Client({ name: "claude-test", version: "1" });
      await client.connect(clientSide);
      const r = (await client.callTool({
        name: "content_create_draft",
        arguments: {
          type: "post",
          fields: { title: "Hello from Claude", slug: "hello", body: "First **draft**." },
        },
      })) as { content: { text: string }[] };
      const { preview } = JSON.parse(r.content[0]?.text ?? "{}") as { preview: string };
      const page = await fetch(preview);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("<strong>draft</strong>");
      // Not live until the owner publishes.
      expect((await fetch(`${app.siteUrl}/blog/hello`)).status).toBe(404);
    } finally {
      await app.close();
    }
  }, 30000);
});
