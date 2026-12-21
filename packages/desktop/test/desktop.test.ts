import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { startDesktop } from "../src/index.ts";

describe("desktop extension start-up", () => {
  it("creates a site folder, serves it, and lets Claude draft a post it can preview", async () => {
    const siteDir = join(mkdtempSync(join(tmpdir(), "cf-desktop-")), "My Site");
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const opened: string[] = [];
    const app = await startDesktop(
      {
        CONTENTFLURRY_SITE_DIR: siteDir,
        CONTENTFLURRY_PORT: "4600",
        CONTENTFLURRY_LOG_LEVEL: "error",
      },
      serverSide,
      (url) => opened.push(url),
    );
    try {
      expect(readFileSync(join(siteDir, "contentflurry.config.ts"), "utf8")).toContain(
        "export default",
      );
      expect((await fetch(`${app.siteUrl}/`)).status).toBe(200);

      const client = new Client({ name: "claude-test", version: "1" });
      await client.connect(clientSide);
      const r = (await client.callTool({
        name: "content_create",
        arguments: {
          type: "posts",
          fields: { title: "Hello from Claude", slug: "hello", body: "First **draft**." },
        },
      })) as { content: { text: string }[] };
      const { preview } = JSON.parse(r.content[0]?.text ?? "{}") as { preview: string };
      const page = await fetch(preview);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("<strong>draft</strong>");
      // Not live until the owner publishes.
      expect((await fetch(`${app.siteUrl}/blog/hello`)).status).toBe(404);

      // A picture from this computer, checked by its bytes, so nothing else can be read this way.
      const add = async (path: string) =>
        (
          (await client.callTool({ name: "media_create", arguments: { path } })) as {
            content: { text: string }[];
          }
        ).content[0]?.text ?? "";
      const photo = new URL("../../../examples/demo/images/garden-rows.webp", import.meta.url);
      const added = JSON.parse(await add(fileURLToPath(photo))) as { url: string };
      expect((await fetch(`${app.siteUrl}${added.url}`)).status).toBe(404);
      expect(await add(join(siteDir, "contentflurry.config.ts"))).toContain("CF-MED001");
      expect(await add("/nowhere/cat.jpg")).toContain("CF-MED007");
      expect(await add("//elsewhere/cat.jpg")).toContain("CF-MED007");

      // admin_open signs the owner in through their browser; the token never reaches Claude.
      const o = (await client.callTool({ name: "admin_open", arguments: {} })) as {
        content: { text: string }[];
      };
      expect(o.content[0]?.text).not.toContain("t=");
      expect(opened).toHaveLength(1);
      const login = await fetch(opened[0] as string, { redirect: "manual" });
      expect(login.status).toBe(302);
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      const admin = await fetch(`${app.siteUrl}/admin`, { headers: { cookie } });
      expect(await admin.text()).toContain("Hello from Claude");
      // A login link works once.
      expect((await fetch(opened[0] as string, { redirect: "manual" })).status).toBe(403);
      // Claude can open the import page directly.
      await client.callTool({ name: "admin_open", arguments: { page: "import" } });
      const importLogin = await fetch(opened[1] as string, { redirect: "manual" });
      expect(importLogin.headers.get("location")).toBe("/admin/import");
    } finally {
      await app.close();
    }
  }, 30000);

  it("stops when Claude closes, so no site is left running", async () => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "../src/main.ts")], {
      env: {
        ...process.env,
        CONTENTFLURRY_SITE_DIR: join(mkdtempSync(join(tmpdir(), "cf-desktop-")), "site"),
        CONTENTFLURRY_PORT: "4640",
      },
      stdio: ["pipe", "ignore", "pipe"],
    });
    let log = "";
    for await (const chunk of child.stderr) {
      log += chunk;
      if (log.includes("site running")) child.stdin.end();
    }
    expect(log).toContain("site running");
    expect(child.exitCode ?? (await once(child, "exit"))[0]).toBe(0);
  }, 20_000);
});
