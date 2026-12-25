import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Broker, openDatabase } from "@contentflurry/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createLoginLink, mountAdmin, ownerPrincipal } from "../src/index.ts";

const pages = fileURLToPath(new URL("../src/pages", import.meta.url));

// The demo runs several sites in one process. A section is made once for all of them, so anything
// it kept at the top of its file would be shared between sites. What belongs to one site is on c.var.
describe("admin sections", () => {
  const sections = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => ({ f, code: readFileSync(join(pages, f), "utf8") }))
    .filter(({ code }) => /^export const \w+ = new Hono<AdminEnv>\(\);$/m.test(code));

  it("are found", () => {
    expect(sections.map(({ f }) => f)).toEqual(expect.arrayContaining(["staff/webhooks.ts"]));
  });

  it("keep nothing at the top of their file that could belong to one site", () => {
    const kept = sections.flatMap(({ f, code }) =>
      code
        .split("\n")
        .filter((line) => /^(let |var |const \w+ = new (Map|Set|WeakMap|Array)\b)/.test(line))
        .map((line) => `${f}: ${line}`),
    );
    expect(kept).toEqual([]);
  });
});

describe("two sites in one process", () => {
  // Each with its own broker and secret, as the demo opens them.
  const open = (secret: string) => {
    const broker = new Broker({
      db: openDatabase(":memory:"),
      mediaDir: mkdtempSync(join(tmpdir(), "cf-sections-")),
    });
    const app = new Hono();
    mountAdmin(app, { broker, secret, agentId: "agent:claude-desktop" });
    let cookie = "";
    const request = (path: string, init: RequestInit = {}) =>
      app.request(path, { ...init, headers: { cookie, ...init.headers } });
    return {
      broker,
      async signIn() {
        const link = new URL(createLoginLink(secret, "http://localhost"));
        const res = await app.request(link.pathname + link.search);
        cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
      },
      get: async (path: string) => (await request(path)).text(),
      async post(path: string, fields: Record<string, string>) {
        const page = await (await request("/admin/trash")).text();
        const form = new URLSearchParams({
          _csrf: /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "",
          ...fields,
        });
        return request(path, {
          method: "POST",
          body: form,
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: "http://localhost",
            host: "localhost",
          },
        });
      },
    };
  };

  it("each sees only its own webhooks and trash", async () => {
    const one = open("one");
    const two = open("two");
    await one.signIn();
    await two.signIn();
    const hook = await one.post("/admin/webhooks", {
      name: "Team chat",
      url: "https://chat.example/hook",
      events: "content.published",
    });
    expect(hook.status).toBe(200);
    const draft = one.broker.createDraft(ownerPrincipal, "posts", { title: "Soup", slug: "soup" });
    one.broker.trash.put(ownerPrincipal, draft.id);

    expect(await one.get("/admin/keys")).toContain("Team chat");
    expect(await one.get("/admin/trash")).toContain("Soup");
    expect(await two.get("/admin/keys")).not.toContain("Team chat");
    expect(await two.get("/admin/trash")).toContain("The trash is empty.");
  });
});
