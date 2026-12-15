import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const here = { origin: "http://localhost", host: "localhost" };

async function site() {
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-visit-")) });
  return createSite(fixture, env, createLogger({ sink: () => {} }));
}

/** A body that never says how big it is, and counts how much of it was read. */
function endless(type: string, most = 400) {
  let sent = 0;
  const body = new ReadableStream({
    pull(to) {
      if (sent++ >= most) return to.close();
      to.enqueue(new TextEncoder().encode(`f${sent}=${"x".repeat(64 * 1024)}&`));
    },
  });
  return {
    read: () => sent * 64 * 1024,
    init: {
      method: "POST",
      headers: { ...here, "content-type": type },
      body,
      duplex: "half",
    } as RequestInit,
  };
}

describe("what a visitor can send", () => {
  it.each([
    "/admin/passkey/signin",
    "/admin/invite/whatever",
    "/admin/media/upload",
    "/account/sign-in",
    "/_p/newsletter/subscribe",
  ])("stops reading a form that's far too long at %s", async (path) => {
    const { app } = await site();
    const big = endless("application/x-www-form-urlencoded");
    const res = await app.request(path, big.init);
    expect(res.status).toBe(413);
    expect(big.read()).toBeLessThan(1024 * 1024);
  });

  it("refuses a form from a page without an address of its own", async () => {
    const { app } = await site();
    const post = (path: string) =>
      app.request(path, { method: "POST", headers: { ...here, origin: "null" } });
    expect((await post("/admin/passkey/signin/options")).status).toBe(403);
    expect((await post("/admin/invite/whatever")).status).toBe(403);
  });
});
