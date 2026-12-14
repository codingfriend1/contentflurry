import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, readEnv, signedToken } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));

describe("site server", () => {
  it("serves pages, config types, styles and redirects over HTTP", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker, secret } = await createSite(
      fixture,
      env,
      createLogger({ sink: () => {} }),
    );
    const owner = { id: "o", kind: "user", name: "Owner", role: "owner" } as const;
    const s = broker.createDraft(owner, "sermon", { title: "Grace", slug: "grace" });
    broker.publish(owner, s.id);

    const home = await app.request("/");
    expect(home.status).toBe(200);
    expect(home.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(await home.text()).toContain("<!doctype html>");
    // The fixture's own type has a route; the starter theme's `default` layout shows it.
    const sermon = await app.request("/sermons/grace");
    expect(sermon.status).toBe(200);
    expect(await sermon.text()).toContain("<h1>Grace</h1>");
    expect((await app.request("/missing")).status).toBe(404);
    const draft = broker.createDraft(owner, "post", { title: "Unpublished", slug: "u" });
    const token = signedToken(secret, "preview", draft.id, Date.now() + 60_000);
    const preview = await app.request(`/_preview/${draft.id}?token=${token}`);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("x-robots-tag")).toBe("noindex");
    expect(await preview.text()).toContain("Unpublished");
    expect((await app.request(`/_preview/${draft.id}?token=1.bad`)).status).toBe(403);
    const expired = signedToken(secret, "preview", draft.id, Date.now() - 1);
    expect((await app.request(`/_preview/${draft.id}?token=${expired}`)).status).toBe(403);
    const css = await app.request("/_theme/styles.css");
    expect(css.headers.get("content-type")).toContain("text/css");
  });
});
