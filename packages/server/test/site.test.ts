import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, imageWorker, previewPath, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));

describe("site server", () => {
  it("makes a data folder that nobody else on the server can open", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "cf-closed-")), "data");
    const site = await createSite(
      fixture,
      readEnv({ CONTENTFLURRY_DATA_DIR: dir }),
      createLogger({ sink: () => {} }),
    );
    expect(statSync(dir).mode & 0o077).toBe(0);
    site.close();
  });

  it("moves content along when the settings file changes, and says in Site health what it couldn't", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-fit-"));
    const start = (fields: string) => {
      // A folder of its own each time, because Node keeps the first version of a file it imports.
      const site = mkdtempSync(join(tmpdir(), "cf-fit-site-"));
      const content = `{ events: { drafts: true, titleField: "title", fields: { title: { kind: "text" }, ${fields} } } }`;
      writeFileSync(
        join(site, "contentflurry.config.ts"),
        `export default { theme: "@contentflurry/theme-starter", content: ${content} };\n`,
      );
      return createSite(
        site,
        readEnv({ CONTENTFLURRY_DATA_DIR: dir }),
        createLogger({ sink: () => {} }),
      );
    };
    const before = await start(`place: { kind: "text" }, note: { kind: "text" }`);
    const owner = before.broker.principal(ownerPrincipal);
    const data = { title: "Fair", place: "Barn", note: "Bring a coat" };
    const { id } = before.broker.createDraft(owner, "events", data);
    before.close();
    const after = await start(`venue: { kind: "text", renamedFrom: "place" }`);
    expect(after.broker.get(owner, id, { drafts: true }).data.venue).toBe("Barn");
    const link = new URL(createLoginLink(after.secret, "http://localhost"));
    const signIn = await after.app.request(link.pathname + link.search);
    const cookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
    const look = await after.app.request("/admin/area/health", { headers: { cookie } });
    const health = await look.text();
    expect(health).toContain("Saved content without a place");
    expect(health).toContain("<code>note</code>");
    expect(health).not.toContain("<code>place</code>");
    after.close();
  });

  it("serves pages, config types, styles and redirects over HTTP", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker, secret } = await createSite(
      fixture,
      env,
      createLogger({ sink: () => {} }),
    );
    const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;
    broker.principal(owner);
    const s = broker.createDraft(owner, "sermons", { title: "Grace", slug: "grace" });
    broker.publish(owner, s.id);

    const home = await app.request("/");
    expect(home.status).toBe(200);
    expect(home.headers.get("content-security-policy")).toContain("default-src 'self'");
    // Another site can't show it in a frame, to trick a visitor into pressing something.
    expect(home.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(await home.text()).toContain("<!doctype html>");
    // The fixture's own type has a route; the starter theme's `default` layout shows it.
    const sermon = await app.request("/sermons/grace");
    expect(sermon.status).toBe(200);
    expect(await sermon.text()).toContain("<h1>Grace</h1>");
    expect((await app.request("/missing")).status).toBe(404);
    const draft = broker.createDraft(owner, "posts", { title: "Unpublished", slug: "u" });
    const preview = await app.request(previewPath(secret, draft.id, owner.id, Date.now() + 60_000));
    expect(preview.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(preview.status).toBe(200);
    expect(preview.headers.get("x-robots-tag")).toBe("noindex");
    expect(await preview.text()).toContain("Unpublished");
    // Preview mode: any page can be browsed with the draft in place, and links stay in preview.
    const page = broker.publish(
      owner,
      broker.createDraft(owner, "pages", { title: "Old page name", slug: "info" }).id,
    );
    const renamed = broker.updateDraft(
      owner,
      page.id,
      { title: "New page name" },
      { baseVersionId: page.versionId },
    );
    const pagePreview = previewPath(secret, renamed.id, owner.id, Date.now() + 60_000);
    const elsewhere = await (await app.request(`${pagePreview}&path=/sermons/grace`)).text();
    expect(elsewhere).toContain("<h1>Grace</h1>");
    expect(elsewhere).toContain("New page name");
    expect(elsewhere).toContain("You're previewing a draft");
    expect(elsewhere).toContain(`/_preview/${renamed.id}?by=o&amp;token=`);
    const styles = /href="(\/_theme\/styles\.css\?v=[\w-]+)"/.exec(elsewhere)?.[1] ?? "";
    expect(styles).not.toBe("");
    // Named with its fingerprint, the styles can be kept for a year; the bare address is asked again.
    const kept = await app.request(styles);
    expect(kept.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await kept.text()).toBe(await (await app.request("/_theme/styles.css")).text());
    expect((await app.request("/_theme/styles.css?v=old")).headers.get("cache-control")).toBe(
      "no-cache",
    );
    expect(await (await app.request("/sermons/grace")).text()).not.toContain("New page name");
    expect((await app.request(`/_preview/${draft.id}?token=1.bad`)).status).toBe(403);
    const expired = previewPath(secret, draft.id, owner.id, Date.now() - 1);
    expect((await app.request(expired)).status).toBe(403);
    const css = await app.request("/_theme/styles.css");
    expect(css.headers.get("content-type")).toContain("text/css");
    // Asked again, unchanged: a few bytes instead of the whole file.
    const tag = css.headers.get("etag") ?? "";
    expect(tag).not.toBe("");
    const again = await app.request("/_theme/styles.css", { headers: { "If-None-Match": tag } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
  });

  it("passes the owner's theme settings to layouts, and their colors to the design tokens", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker, renderer } = await createSite(
      fixture,
      env,
      createLogger({ sink: () => {} }),
    );
    const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;
    expect(Object.keys(renderer.theme.options)).toEqual([
      "background",
      "text",
      "accent",
      "bodyFont",
      "showSummaries",
      "showDates",
      "darkToo",
      "showPictures",
      "perPage",
    ]);
    expect(await (await app.request("/")).text()).not.toContain("opt-no-dates");
    const draft = broker.createDraft(owner, "design", {
      themeSettings: {
        [renderer.theme.id]: {
          accent: "#8a3b12",
          showDates: false,
          showSummaries: "nonsense",
          unknown: true,
        },
      },
    });
    broker.publish(owner, draft.id);
    const home = await (await app.request("/")).text();
    expect(home).toContain('class="opt-no-dates"');
    expect(home).not.toContain("opt-no-summaries");
    expect(await (await app.request("/_theme/tokens.css")).text()).toContain(
      "--cf-color-accent: #8a3b12;",
    );
  });

  it("serves design settings as CSS variables and only the theme's own fonts", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker, renderer } = await createSite(
      fixture,
      env,
      createLogger({ sink: () => {} }),
    );
    const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;
    expect(await (await app.request("/_theme/tokens.css")).text()).toBe("");
    const draft = broker.createDraft(owner, "design", {
      themeSettings: { [renderer.theme.id]: { accent: "#123456" } },
    });
    expect(await (await app.request("/_theme/tokens.css")).text()).toBe("");
    broker.publish(owner, draft.id);
    const tokens = await app.request("/_theme/tokens.css");
    expect(tokens.headers.get("content-type")).toContain("text/css");
    expect(await tokens.text()).toContain("--cf-color-accent: #123456;");
    // Unchanged, the browser keeps what it has; any change makes a new fingerprint.
    const before = tokens.headers.get("etag") ?? "";
    const stale = await app.request("/_theme/tokens.css", { headers: { "If-None-Match": before } });
    expect(stale.status).toBe(304);
    expect((await app.request("/_theme/fonts/missing.woff2")).status).toBe(404);
    expect((await app.request("/_theme/fonts/..%2Fstyles.css")).status).toBe(404);
  });

  it("starts with a broken plugin, and the owner approves a working one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-site-"));
    writeFileSync(
      join(dir, "contentflurry.config.ts"),
      'export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/good", "./plugins/broken"] };\n',
    );
    mkdirSync(join(dir, "plugins/good"), { recursive: true });
    mkdirSync(join(dir, "plugins/broken"), { recursive: true });
    writeFileSync(
      join(dir, "plugins/good/plugin.ts"),
      `import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "good", version: "1.0.0", description: "Counts things.",
  permissions: [{ can: ["see"], tables: ["posts"] }],
  content: { count: { fields: { n: f.int() } } },
  actions: { ping: () => "pong" },
});`,
    );
    writeFileSync(join(dir, "plugins/broken/plugin.ts"), "export default { name: 'Bad Name' };");
    const log: string[] = [];
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
    const site = await createSite(dir, env, createLogger({ sink: (line) => log.push(line) }));
    const { app, broker, plugins, secret } = site;
    expect((await app.request("/")).status).toBe(200);
    expect(log.join("\n")).toContain("Plugin not loaded");
    // One that was never approved isn't broken: it did nothing before either.
    const broken = { what: "the plugin in ./plugins/broken", why: expect.stringMatching(/name/) };
    expect(site.broken()).toEqual([broken]);
    expect(broker.types["plugins.good.count"]).toBeDefined();
    await expect(plugins.call("good", "actions/ping", {})).rejects.toThrow(/approval/);

    const link = new URL(createLoginLink(secret, "http://localhost"));
    const login = await app.request(link.pathname + link.search);
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    const pageHtml = await (await app.request("/admin/plugins", { headers: { cookie } })).text();
    expect(pageHtml).toContain("Read your posts (published)");
    expect(pageHtml).toContain("broken");
    const csrf = /name="_csrf" value="([^"]+)"/.exec(pageHtml)?.[1] ?? "";
    // Only what was on the page is approved.
    const unseen = await app.request("/admin/plugins/good", {
      method: "POST",
      body: new URLSearchParams({ _csrf: csrf, action: "approve" }),
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
    });
    expect(unseen.status).toBe(302);
    expect(plugins.status("good").unapproved).toEqual(
      plugins.status("good").plugin.info.permissions,
    );
    const approve = await app.request("/admin/plugins/good", {
      method: "POST",
      body: new URLSearchParams([
        ["_csrf", csrf],
        ["action", "approve"],
        ...plugins.status("good").plugin.info.permissions.map((p) => ["permission", p]),
      ]),
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
    });
    expect(approve.status).toBe(302);
    expect(await plugins.call("good", "actions/ping", {})).toBe("pong");
  });

  it("runs the newsletter plugin: a signup form on every page that stores subscribers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-site-"));
    const newsletter = fileURLToPath(new URL("../../testing/plugins/newsletter", import.meta.url));
    writeFileSync(
      join(dir, "contentflurry.config.ts"),
      `export default { theme: "@contentflurry/theme-editorial", plugins: [${JSON.stringify(newsletter)}] };\n`,
    );
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
    const { app, broker, plugins } = await createSite(dir, env, createLogger({ sink: () => {} }));
    const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;
    expect(await (await app.request("/")).text()).not.toContain("cf-newsletter");
    const post = (body: Record<string, string>, origin = "http://localhost") =>
      app.request("/_p/newsletter/subscribe", {
        method: "POST",
        body: new URLSearchParams(body),
        headers: { "content-type": "application/x-www-form-urlencoded", origin, host: "localhost" },
      });
    expect((await post({ email: "a@b.example" })).status).toBe(404);

    broker.plugins.approve(
      owner,
      "newsletter",
      plugins.status("newsletter").plugin.info.permissions,
    );
    const home = await (await app.request("/")).text();
    expect(home).toContain('<form action="/_p/newsletter/subscribe" method="post">');
    expect(home).not.toContain("cf-slot");

    expect((await post({ email: "a@b.example" }, "https://evil.example")).status).toBe(403);
    const ok = await post({ email: " A@B.example " });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("You're subscribed");
    await post({ email: "a@b.example" });
    await post({ email: "bot@b.example", website: "spam" });
    expect(await (await post({ email: "nope" })).text()).toContain("doesn't look like an email");
    const subs = broker.find(owner, "plugins.newsletter.subscriber", { drafts: true, limit: 10 });
    expect(subs.map((d) => d.data.email)).toEqual(["a@b.example"]);
    expect(plugins.outbox).toHaveLength(1);
    expect(subs[0]?.createdBy).toBe("plugin:newsletter");

    broker.plugins.turnOff(owner, "newsletter");
    expect(await (await app.request("/")).text()).not.toContain("cf-newsletter");
  });

  it("ends a preview link when the person who made it loses access", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker, secret } = await createSite(
      fixture,
      env,
      createLogger({ sink: () => {} }),
    );
    const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;
    broker.principal(owner);
    const join_ = (role: string) =>
      broker.invites.accept(broker.invites.create(owner, { name: role, roles: [role] })).principal;
    const eve = join_("editor");
    const draft = broker.createDraft(owner, "posts", { title: "Embargoed", slug: "e" });
    const status = async (path: string) => (await app.request(path)).status;
    const link = previewPath(secret, draft.id, eve.id, Date.now() + 60_000);
    expect(await status(link)).toBe(200);
    // Nobody can claim someone else made it.
    expect(await status(link.replace(encodeURIComponent(eve.id), owner.id))).toBe(403);
    broker.staff.update(owner, eve.id, { roles: ["writer"] });
    expect(await status(link)).toBe(403);
    broker.staff.update(owner, eve.id, { roles: ["editor"] });
    expect(await status(link)).toBe(200);
    broker.staff.remove(owner, eve.id);
    expect(await status(link)).toBe(403);
    expect(await status(previewPath(secret, draft.id, "user:nobody", Date.now() + 60_000))).toBe(
      403,
    );
  });

  it("keeps an image private until a live page uses it", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker, secret } = await createSite(
      fixture,
      env,
      createLogger({ sink: () => {} }),
    );
    const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;
    broker.principal(owner);
    const m = broker.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]),
      filename: "secret.jpg",
    });
    const visit = (path: string, cookie = "") => app.request(path, { headers: { cookie } });
    const post = broker.createDraft(owner, "posts", {
      title: "Soon",
      slug: "soon",
      body: { type: "doc", content: [{ type: "image", attrs: { src: m.url, mediaId: m.id } }] },
    });
    expect((await visit(m.url)).status).toBe(404);
    expect((await visit(m.url, "cf_session=made-up")).status).toBe(404);

    // Someone signed in sees it, and nothing between them and the site may keep a copy.
    const { session } = broker.invites.accept(
      broker.invites.create(owner, { name: "Eve", roles: ["editor"] }),
    );
    const signedIn = await visit(m.url, `cf_session=${session}`);
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get("cache-control")).toBe("private, no-store");

    // A preview carries a pass for its own images, and for nothing else.
    const html = await (
      await visit(previewPath(secret, post.id, owner.id, Date.now() + 60_000))
    ).text();
    const pass = /\/media\/[^"\s]+\?pass=[^"\s]+/.exec(html)?.[0] ?? "";
    expect((await visit(pass)).status).toBe(200);
    const other = broker.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 8, 8]),
      filename: "other.jpg",
    });
    expect((await visit(`${other.url}${pass.slice(pass.indexOf("?"))}`)).status).toBe(404);

    broker.publish(owner, post.id);
    const live = await visit(m.url);
    expect(live.status).toBe(200);
    expect(live.headers.get("cache-control")).toContain("public");
    expect(await (await visit("/blog/soon")).text()).not.toContain("?pass=");
    broker.unpublish(owner, post.id);
    expect((await visit(m.url)).status).toBe(404);

    // Opening it to everyone is publishing it, so it takes someone who can publish everything.
    const ann = broker.invites.accept(
      broker.invites.create(owner, { name: "Ann", roles: ["writer"] }),
    ).principal;
    expect(() => broker.images.update(ann, m.id, { open: true })).toThrow();
    expect((await visit(m.url)).status).toBe(404);
    broker.images.update(owner, m.id, { open: true });
    expect((await visit(m.url)).status).toBe(200);
  });

  it("serves images safely and redirects old addresses to them", async () => {
    const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-site-")) });
    const { app, broker } = await createSite(fixture, env, createLogger({ sink: () => {} }));
    const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const m = broker.images.create(owner, { bytes, filename: "coin.jpg" });
    broker.images.update(owner, m.id, { open: true });
    const res = await app.request(m.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    // A sandbox would stop the browser's PDF viewer.
    const pdf = broker.images.create(owner, {
      bytes: new TextEncoder().encode("%PDF-1.7"),
      filename: "notes.pdf",
      pdfs: true,
    });
    broker.images.update(owner, pdf.id, { open: true });
    const opened = await app.request(pdf.url);
    expect(opened.headers.get("content-type")).toBe("application/pdf");
    expect(opened.headers.get("x-content-type-options")).toBe("nosniff");
    expect(opened.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
    expect((await app.request(`/media/${m.id}/other.jpg`)).status).toBe(404);
    expect((await app.request("/media/not-an-id/coin.jpg")).status).toBe(404);

    // Smaller copies are served beside the original, and rich text images list them in srcset.
    broker.images.setSizes(imageWorker, m.id, {
      width: 1200,
      height: 600,
      sizes: [{ width: 480, bytes: Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1]) }],
    });
    const small = await app.request(`/media/${m.id}/w480.webp`);
    expect(small.status).toBe(200);
    expect(small.headers.get("content-type")).toBe("image/webp");
    expect((await app.request(`/media/${m.id}/w960.webp`)).status).toBe(404);
    const post = broker.createDraft(owner, "posts", {
      title: "Coins",
      slug: "coins",
      body: {
        type: "doc",
        content: [{ type: "image", attrs: { src: m.url, alt: "A coin", mediaId: m.id } }],
      },
    });
    broker.publish(owner, post.id);
    const html = await (await app.request("/blog/coins")).text();
    expect(html).toContain(`srcset="/media/${m.id}/w480.webp 480w, ${m.url} 1200w"`);
    expect(html).toContain('width="1200" height="600"');

    broker.redirects.save(owner, "/wp-content/uploads/2023/08/coin.jpg", m.url);
    const old = await app.request("/wp-content/uploads/2023/08/coin.jpg");
    expect(old.status).toBe(301);
    expect(old.headers.get("location")).toBe(m.url);
    // The owner can send it elsewhere later, so a browser asks again within the hour.
    expect(old.headers.get("cache-control")).toBe("public, max-age=3600");
  });
});
