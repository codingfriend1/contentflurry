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

  it("serves design settings as CSS variables and only the theme's own fonts", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker } = await createSite(fixture, env, createLogger({ sink: () => {} }));
    const owner = { id: "o", kind: "user", name: "Owner", role: "owner" } as const;
    expect(await (await app.request("/_theme/tokens.css")).text()).toBe("");
    const draft = broker.createDraft(owner, "design", { accentColor: "#123456" });
    expect(await (await app.request("/_theme/tokens.css")).text()).toBe("");
    broker.publish(owner, draft.id);
    const tokens = await app.request("/_theme/tokens.css");
    expect(tokens.headers.get("content-type")).toContain("text/css");
    expect(await tokens.text()).toContain("--cf-color-accent: #123456;");
    expect((await app.request("/_theme/fonts/missing.woff2")).status).toBe(404);
    expect((await app.request("/_theme/fonts/..%2Fstyles.css")).status).toBe(404);
  });

  it("serves images safely and redirects old addresses to them", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker } = await createSite(fixture, env, createLogger({ sink: () => {} }));
    const owner = { id: "o", kind: "user", name: "Owner", role: "owner" } as const;
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const m = broker.addMedia(owner, { bytes, filename: "coin.jpg" });
    const res = await app.request(m.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect((await app.request(`/media/${m.id}/other.jpg`)).status).toBe(404);
    expect((await app.request("/media/not-an-id/coin.jpg")).status).toBe(404);

    broker.setRedirect(owner, "/wp-content/uploads/2023/08/coin.jpg", m.url);
    const old = await app.request("/wp-content/uploads/2023/08/coin.jpg");
    expect(old.status).toBe(301);
    expect(old.headers.get("location")).toBe(m.url);
  });
});
