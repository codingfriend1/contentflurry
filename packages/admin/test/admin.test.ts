import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Broker,
  markdownToDoc,
  openDatabase,
  type Principal,
  parseThemeOptions,
} from "@contentflurry/core";
import { f } from "@contentflurry/schema";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createLoginLink, mountAdmin, ownerPrincipal } from "../src/index.ts";

const agent: Principal = {
  id: "agent:claude-desktop",
  kind: "agent",
  name: "Claude",
  roles: ["claude"],
};
/** An agent as the site has it, with the roles it was given. */
const stored = (a: { id: string; name: string }) =>
  broker.principal({ id: a.id, kind: "agent", name: a.name });
let broker: Broker;
let app: Hono;
let cookie: string;

async function signIn() {
  const link = new URL(createLoginLink("s", "http://localhost"));
  const res = await app.request(link.pathname + link.search);
  expect(res.status).toBe(302);
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function get(path: string) {
  const res = await app.request(path, { headers: { cookie } });
  return { status: res.status, text: await res.text(), headers: res.headers };
}

async function post(path: string, fields: Record<string, string | string[]>, csrf = true) {
  const form = new URLSearchParams();
  if (csrf) {
    const token = /name="_csrf" value="([^"]+)"/.exec((await get("/admin/claude")).text)?.[1] ?? "";
    form.append("_csrf", token);
  }
  for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) form.append(k, one);
  return app.request(path, {
    method: "POST",
    body: form,
    headers: {
      cookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: "http://localhost",
      host: "localhost",
    },
  });
}

/** A site of its own for each test, with these kinds besides the built-in ones. */
async function startSite(types: ConstructorParameters<typeof Broker>[0]["types"] = {}) {
  broker = new Broker({
    db: openDatabase(":memory:"),
    mediaDir: mkdtempSync(join(tmpdir(), "cf-admin-media-")),
    peopleFields: { plan: { kind: "choice", choices: { free: "Free", paid: "Paid" } } },
    types,
  });
  app = new Hono();
  mountAdmin(app, {
    broker,
    secret: "s",
    agentId: agent.id,
    site: {
      render: async () => ({
        status: 200,
        html: '<link rel="stylesheet" href="/_theme/tokens.css" /><h1>Home</h1>',
      }),
      css: () =>
        readFileSync(new URL("../../../themes/editorial/styles.css", import.meta.url), "utf8"),
      options: () =>
        parseThemeOptions(
          readFileSync(new URL("../../../themes/editorial/theme.json", import.meta.url), "utf8"),
        ),
    },
  });
  await signIn();
}
beforeEach(() => startSite());

describe("admin", () => {
  it("uses the public https address behind a host's proxy", async () => {
    const proxied = new Hono();
    mountAdmin(proxied, {
      broker,
      secret: "s",
      agentId: agent.id,
      publicUrl: "https://example.com",
    });
    // The proxy talks plain http to the app; the browser saw https://example.com.
    const link = new URL(createLoginLink("s", "https://example.com"));
    const res = await proxied.request(`http://internal:3000${link.pathname}${link.search}`);
    expect(res.headers.get("set-cookie")).toMatch(/; Secure/);
    const signedInCookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
    const invite = await proxied.request("http://internal:3000/admin/staff", {
      headers: { cookie: signedInCookie },
    });
    expect(invite.status).toBe(200);
    // Locally (no public address) the cookie stays usable over http.
    expect(
      (await app.request(new URL(createLoginLink("s", "http://localhost")).pathname)).status,
    ).toBeLessThan(500);
  });

  it("invites an editor who can publish but can't manage people or Claude", async () => {
    const invite = await (
      await post("/admin/staff/invite", { name: "sam@example.com", role: ["editor"] })
    ).text();
    expect(invite).toContain("Copy this link");
    const token = /\/admin\/invite\/([\w-]+)/.exec(invite)?.[1] ?? "";
    expect(token).not.toBe("");
    expect((await get("/admin/staff")).text).not.toContain(token);

    const ownerCookie = cookie;
    const welcome = await app.request(`/admin/invite/${token}`);
    const welcomeText = await welcome.text();
    expect(welcomeText).toContain("invited");
    expect(welcomeText).not.toMatch(/<input[^>]*name="name"/);
    const join = await app.request(`/admin/invite/${token}`, {
      method: "POST",
      body: new URLSearchParams({}),
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
    });
    expect(join.status).toBe(303);
    cookie = join.headers.get("set-cookie")?.split(";")[0] ?? "";
    // A second use of the same link fails.
    const again = await app.request(`/admin/invite/${token}`, {
      method: "POST",
      body: new URLSearchParams({}),
    });
    expect(again.status).toBe(403);

    const home = (await get("/admin")).text;
    expect(home).toContain("sam@example.com");
    expect(home).not.toContain('href="/admin/area/staff"');
    expect((await get("/admin/staff")).text).toContain("not allowed");
    await post("/admin/claude", { role: "editor" });
    expect(stored(agent).roles).toEqual(["claude"]);
    await post("/admin/save/posts", {
      _id: "",
      _version: "",
      title: "By Sam",
      slug: "by-sam",
      _then: "publish",
    });
    expect(broker.bySlug(ownerPrincipal, "posts", "by-sam")?.status).toBe("published");

    // The owner removes Sam, which ends Sam's session.
    cookie = ownerCookie;
    const sam = broker.staff.find(ownerPrincipal).find((p) => p.name === "sam@example.com");
    await post(`/admin/staff/${sam?.id}/remove`, {});
    expect(broker.staff.find(ownerPrincipal).map((p) => p.name)).not.toContain("sam@example.com");
  });

  it("uploads images, flags missing descriptions and offers them in the editor", async () => {
    const token = /name="_csrf" value="([^"]+)"/.exec((await get("/admin/claude")).text)?.[1] ?? "";
    const form = new FormData();
    form.append("_csrf", token);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);
    form.append("files", new File([png], "Field Trip.png", { type: "image/png" }));
    const res = await app.request("/admin/media/upload", {
      method: "POST",
      body: form,
      headers: { cookie, origin: "http://localhost", host: "localhost" },
    });
    expect(res.status).toBe(303);
    const id = /\/admin\/media\/([^?]+)/.exec(res.headers.get("location") ?? "")?.[1] ?? "";

    const list = (await get("/admin/media")).text;
    expect(list).toContain("field-trip.png");
    expect(list).toContain("No description");

    await post(`/admin/media/${id}`, { alt: "Children by a lake", caption: "Spring trip" });
    expect(broker.images.get(ownerPrincipal, id)).toMatchObject({
      alt: "Children by a lake",
      caption: "Spring trip",
    });
    expect((await get("/admin/media")).text).not.toContain('class="tile-flag"');

    // The chooser reads each picture's words from the library page.
    expect((await get("/admin/media")).text).toContain("Children by a lake");

    // The page script sends one file at a time and gets an answer it can show beside it.
    const sendFile = async (bytes: Uint8Array<ArrayBuffer>, name: string) => {
      const one = new FormData();
      one.append("_csrf", token);
      one.append("files", new File([bytes], name));
      const answer = await app.request("/admin/media/upload", {
        method: "POST",
        body: one,
        headers: {
          cookie,
          origin: "http://localhost",
          host: "localhost",
          accept: "application/json",
        },
      });
      return (await answer.json()) as {
        added: { id: string; already: boolean }[];
        failed: { name: string; why: string }[];
      };
    };
    expect((await sendFile(png, "again.png")).added).toMatchObject([{ id, already: true }]);
    const refused = await sendFile(Uint8Array.from([1, 2, 3]), "notes.txt");
    expect(refused).toMatchObject({ added: [], failed: [{ name: "notes.txt" }] });
    expect(refused.failed[0]?.why).toMatch(/PNG/i);

    const editPage = (await get("/admin/new/posts")).text;

    // A cover image is chosen from the library, not typed as JSON, and can be removed again.
    expect(editPage).toContain('class="field media-field"');
    expect(editPage).toContain(`<input type="radio" name="cover" value="${id}"`);
    await post("/admin/save/posts", {
      _id: "",
      _version: "",
      title: "Trip",
      slug: "trip",
      cover: id,
    });
    const trip = broker.find(ownerPrincipal, "posts", {
      query: { slug: "trip" },
      drafts: true,
    })[0];
    expect(trip?.data.cover).toBe(id);
    const tripPage = (await get(`/admin/edit/${trip?.id}`)).text;
    expect(tripPage).toContain("field-trip.png");
    expect(tripPage).toContain("Description: Children by a lake");
    expect(tripPage).toMatch(new RegExp(`value="${id}" checked`));
    await post("/admin/save/posts", {
      _id: trip?.id ?? "",
      _version: trip?.versionId ?? "",
      title: "Trip",
      slug: "trip",
      cover: "",
    });
    expect(
      broker.find(ownerPrincipal, "posts", { query: { slug: "trip" }, drafts: true })[0]?.data
        .cover,
    ).toBeNull();
  });

  it("says what's worth a look before publishing, and puts a typed description on its picture", async () => {
    const image = (src: string) => ({ type: "image", attrs: { src, alt: "" } });
    const body = { type: "doc", content: [image("/media/1/a.webp"), image("/media/2/b.webp")] };
    const fields = { title: "Garlic", slug: "garlic", body__json: JSON.stringify(body) };
    expect((await get("/admin/new/posts")).text).toContain("Save once");
    const saved = await post("/admin/autosave/posts", fields);
    const { id, versionId, checks } = (await saved.json()) as Record<string, string>;
    expect(checks?.match(/This picture has no description/g)).toHaveLength(2);

    const typed = { "_alt:body:/media/1/a.webp": " Rows of <garlic> " };
    const again = { ...fields, ...typed, _id: id ?? "", _version: versionId ?? "" };
    await post("/admin/save/posts", { ...again, _then: "publish" });
    const doc = broker.get(broker.principal(ownerPrincipal), id ?? "");
    expect(doc.publishedVersionId).toBeTruthy();
    expect(doc.data.body).toMatchObject({
      content: [{ attrs: { alt: "Rows of <garlic>" } }, { attrs: { alt: "" } }],
    });
    const page = (await get(`/admin/edit/${id}`)).text;
    expect(page.match(/This picture has no description/g)).toHaveLength(1);
    expect(page).toContain('name="_alt:body:/media/2/b.webp"');
  });

  it("lists live pages with something to fix, and not drafts", async () => {
    const owner = broker.principal(ownerPrincipal);
    expect((await get("/admin/fixes")).text).toContain("Nothing is live yet");
    const make = (title: string, href: string) =>
      broker.createDraft(owner, "pages", {
        title,
        slug: title.toLowerCase(),
        body: markdownToDoc(`[<b>here](${href})`),
      }).id;
    broker.publish(owner, make("Fine", "/fine"));
    expect((await get("/admin/fixes")).text).toContain("Nothing to fix on your live page");
    for (let i = 0; i < 51; i++) broker.publish(owner, make(`Broken${i}`, "/gone"));
    make("Unpublished", "/gone");
    const { text } = await get("/admin/fixes");
    expect(text).toContain("51 of 52 live pages");
    expect(text).toContain("“&lt;b&gt;here” links to");
    expect(text).not.toContain("Unpublished");
    expect(text).toContain("Load 1 more");
    expect((await get("/admin/fixes?show=100")).text).not.toContain("Load 1 more");
  });

  it("autosaves drafts into one version per writing session", async () => {
    const page = (await get("/admin/new/posts")).text;
    expect(page).toContain('data-autosave="/admin/autosave/posts"');
    const first = await post("/admin/autosave/posts", {
      _id: "",
      _version: "",
      title: "Draft",
      slug: "",
    });
    const made = (await first.json()) as { id: string; versionId: string };
    let version = made.versionId;
    for (const title of ["Draft one", "Draft one two"]) {
      const res = await post("/admin/autosave/posts", {
        _id: made.id,
        _version: version,
        title,
        slug: "draft",
      });
      version = ((await res.json()) as { versionId: string }).versionId;
    }
    expect(version).toBe(made.versionId);
    // An empty address was made from the title.
    expect(
      broker.find(ownerPrincipal, "posts", { query: { slug: "draft" }, drafts: true }),
    ).toHaveLength(1);
    expect(broker.history.find(ownerPrincipal, made.id)).toHaveLength(1);
    // A stale version is refused, so an old tab can't overwrite newer work.
    await post("/admin/save/posts", {
      _id: made.id,
      _version: version,
      title: "Saved",
      slug: "draft",
    });
    const stale = await post("/admin/autosave/posts", {
      _id: made.id,
      _version: version,
      title: "Old tab",
      slug: "draft",
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "CF-DOC003" });
  });

  it("previews a draft at phone width in a frame", async () => {
    const draft = broker.createDraft(ownerPrincipal, "posts", {
      title: "Small screens",
      slug: "small",
    });
    expect((await get(`/admin/edit/${draft.id}`)).text).toContain(
      `href="/admin/preview/${draft.id}"`,
    );
    const res = await get(`/admin/preview/${draft.id}`);
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/<iframe src="\/_preview\/[^"]+token=/);
    expect(res.text).toContain('id="device-phone" checked');
  });

  it("compares two versions word by word", async () => {
    const draft = broker.createDraft(ownerPrincipal, "posts", {
      title: "Lake trip",
      slug: "lake",
      body: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "We walked to the lake." }] },
        ],
      },
    });
    const next = broker.updateDraft(
      ownerPrincipal,
      draft.id,
      {
        title: "Lake day",
        body: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "We ran to the lake." }] },
          ],
        },
      },
      { baseVersionId: draft.versionId },
    );
    const page = (await get(`/admin/versions/${next.id}`)).text;
    expect(page).toContain("<del>walked</del>");
    expect(page).toContain("<ins>ran</ins>");
    expect(page).toMatch(/Before<\/dt>\s*<dd>Lake trip/);
    expect(page).toMatch(/After<\/dt>\s*<dd>Lake day/);
    expect((await get(`/admin/edit/${next.id}`)).text).toContain(
      `/admin/versions/${next.id}?from=${draft.versionId}`,
    );
  });

  it("draws a control for each setting the theme declares, and saves only declared values", async () => {
    const page = (await get("/admin/new/design")).text;
    expect(page).not.toContain('type="color"');
    expect(page).toContain('name="opt_colors" value="classic" checked');
    expect(page).toMatch(/<span class="kit-name">Night<\/span>/);
    expect(page).toContain('name="opt_header" value="split" checked');
    expect(page).toContain('name="opt_showTopics" value="true" checked');

    await post("/admin/save/design", {
      opt_colors: "night",
      opt_header: "centered",
      opt_showTopics: "",
      opt_bogus: "1",
    });
    const saved = broker.find(ownerPrincipal, "design", { drafts: true, limit: 1 })[0];
    expect(
      (saved?.data.themeSettings as Record<string, Record<string, unknown>>)?.site,
    ).toMatchObject({
      colors: "night",
      header: "centered",
      showTopics: false,
    });
    expect(
      (saved?.data.themeSettings as Record<string, Record<string, unknown>>)?.site,
    ).not.toHaveProperty("bogus");
    expect((await get(`/admin/edit/${saved?.id}`)).text).toContain('value="night" checked');

    // The preview carries only the theme's settings, and its CSS has the picked palette.
    const preview = (await get("/admin/design/preview?opt_colors=meadow&other=x")).text;
    expect(preview).toContain('href="/admin/design/tokens.css?opt_colors=meadow"');
    expect((await get("/admin/design/tokens.css?opt_colors=meadow")).text).toContain(
      "--cf-color-background: #fbfaf5;",
    );
    expect((await get("/admin/design/tokens.css?opt_colors=nope")).text).toContain(
      "--cf-color-background: #ffffff;",
    );
  });

  it("edits the menu as rows and stores the same shape themes read", async () => {
    const items = [
      { label: "Articles", children: [{ label: "Grace", url: "/tag/grace" }] },
      { label: "About", url: "/about" },
    ];
    const nav = broker.createDraft(ownerPrincipal, "menus", {
      name: "Main menu",
      slug: "main",
      items,
    });
    const page = (await get(`/admin/edit/${nav.id}`)).text;
    expect(page).toContain('name="menu_rows"');
    expect(page).toContain('value="Grace"');
    expect(page).not.toContain("&quot;children&quot;");

    // Unchanged rows (plus the empty ones) save back to exactly the same menu.
    const rows = (extra: { order: string; label: string; url: string; level: string }[]) => ({
      _id: nav.id,
      _version: broker.get(ownerPrincipal, nav.id, { drafts: true }).versionId,
      name: "Main menu",
      slug: "main",
      menu_rows: "1",
      menu_order: ["1", "2", "3", ...extra.map((e) => e.order), "9"],
      menu_label: ["Articles", "Grace", "About", ...extra.map((e) => e.label), ""],
      menu_url: ["", "/tag/grace", "/about", ...extra.map((e) => e.url), ""],
      menu_level: ["0", "1", "0", ...extra.map((e) => e.level), "0"],
    });
    await post("/admin/save/menus", rows([]));
    expect(broker.get(ownerPrincipal, nav.id, { drafts: true }).data.items).toEqual(items);

    // A new dropdown link ordered right after Grace joins the Articles dropdown.
    await post(
      "/admin/save/menus",
      rows([{ order: "2.5", label: "Purity", url: "/tag/purity", level: "1" }]),
    );
    expect(broker.get(ownerPrincipal, nav.id, { drafts: true }).data.items).toEqual([
      {
        label: "Articles",
        children: [
          { label: "Grace", url: "/tag/grace" },
          { label: "Purity", url: "/tag/purity" },
        ],
      },
      { label: "About", url: "/about" },
    ]);
  });

  it("keeps the place of a post in the trash, and goes back to dates", async () => {
    const live = (type: string, data: Record<string, unknown>) =>
      broker.publish(ownerPrincipal, broker.createDraft(ownerPrincipal, type, data).id).id;
    const article = (slug: string, date: string) =>
      live("posts", { title: slug, slug, publishedAt: date });
    const knead = article("knead-it", "2026-01-01T00:00:00.000Z");
    const mix = article("mix-it", "2026-01-02T00:00:00.000Z");
    const order = () => broker.order.get(ownerPrincipal, "posts");
    const save = (fields: Record<string, string | string[]>) =>
      post("/admin/content/posts/order", fields);

    await save({ order_on: "1", order_id: [knead, mix], order_place: ["1", "2"] });
    expect(order()).toEqual([knead, mix]);
    broker.trash.put(ownerPrincipal, mix);
    await save({ order_on: "1", order_id: [knead], order_place: ["1"] });
    broker.trash.takeOut(ownerPrincipal, mix);
    expect(order()).toEqual([knead, mix]);

    await save({ order_id: [knead, mix], order_place: ["1", "2"] });
    expect(order()).toEqual([]);
  });

  it("puts all posts in one order, apart from the settings", async () => {
    const live = (type: string, data: Record<string, unknown>) =>
      broker.publish(ownerPrincipal, broker.createDraft(ownerPrincipal, type, data).id).id;
    const article = (slug: string, date: string) =>
      live("posts", { title: slug, slug, publishedAt: date });
    const older = article("older-one", "2026-01-01T00:00:00.000Z");
    const newer = article("newer-one", "2026-01-02T00:00:00.000Z");
    const order = () => broker.order.get(ownerPrincipal, "posts");

    expect((await get("/admin/content/posts")).text).toContain("/admin/content/posts/order");
    const before = (await get("/admin/content/posts/order")).text;
    // Not placed yet: newest first, as a list shows them.
    expect(before.indexOf("newer-one")).toBeLessThan(before.indexOf("older-one"));
    await post("/admin/content/posts/order", {
      order_on: "1",
      order_id: [newer, older],
      order_place: ["2", "1"],
    });
    expect(order()).toEqual([older, newer]);
    const after = (await get("/admin/content/posts/order")).text;
    expect(after.indexOf("older-one")).toBeLessThan(after.indexOf("newer-one"));
    expect(broker.find(ownerPrincipal, "posts", { sort: { order: 1 } }).map((d) => d.id)).toEqual(
      expect.arrayContaining([older, newer]),
    );
  });

  it("puts all pages in order too, keeping each type's order apart", async () => {
    const live = (type: string, data: Record<string, unknown>) =>
      broker.publish(ownerPrincipal, broker.createDraft(ownerPrincipal, type, data).id).id;
    const first = live("pages", { title: "First page", slug: "first-page" });
    const second = live("pages", { title: "Second page", slug: "second-page" });
    const tag = live("tags", { name: "Rye", slug: "rye" });
    const arrange = (type: string, ids: string[]) =>
      post(`/admin/content/${type}/order`, {
        order_on: "1",
        order_id: ids,
        order_place: ids.map((_, i) => String(ids.length - i)),
      });

    expect((await get("/admin/content/pages")).text).toContain("/admin/content/pages/order");
    const before = (await get("/admin/content/pages/order")).text;
    // Not placed yet: oldest first, so a new page joins the end.
    expect(before.indexOf("First page")).toBeLessThan(before.indexOf("Second page"));
    await arrange("pages", [first, second]);
    await arrange("tags", [tag]);
    expect(broker.order.get(ownerPrincipal, "pages")).toEqual([second, first]);
    expect(broker.order.get(ownerPrincipal, "tags")).toEqual([tag]);
    expect(broker.find(ownerPrincipal, "pages", { sort: { order: 1 } })[0]?.id).toBe(second);
    // Going by date again forgets only that type's order.
    await post("/admin/content/tags/order", { order_id: [tag], order_place: ["1"] });
    expect(broker.order.get(ownerPrincipal, "tags")).toEqual([]);
    expect(broker.order.get(ownerPrincipal, "pages")).toEqual([second, first]);
    expect((await get("/admin/content/menus/order")).status).toBe(404);
  });

  it("gives Claude other roles, keeps every ticked box, and pauses it", async () => {
    const claude = () => stored(agent);
    await post("/admin/claude", { role: ["writer", "claude"] });
    expect(claude().roles?.toSorted()).toEqual(["claude", "writer"]);
    const page = (await get("/admin/claude")).text;
    expect(page).toMatch(/value="writer" checked/);
    expect(page).not.toMatch(/value="editor" checked/);
    expect(page).toContain("Claude can't publish with these.");
    await post("/admin/claude", { role: "editor" });
    expect((await get("/admin/claude")).text).toContain("Claude can publish without asking you.");
    // None at all is a mistake: pausing is the way to stop it.
    expect(await (await post("/admin/claude", {})).text()).toContain("at least one role");
    await post("/admin/claude/pause", { paused: "yes" });
    expect(claude().paused).toBe(true);
    expect((await get("/admin/claude")).text).toContain("Claude is paused.");
    await post("/admin/claude/pause", { paused: "no" });
    expect(claude().paused).toBeFalsy();
    expect(claude().roles).toEqual(["editor"]);
  });

  it("sets a last day, pauses someone, and shows both in the access review", async () => {
    const { principal: sam } = broker.invites.accept(
      broker.invites.create(ownerPrincipal, { name: "Sam", roles: ["editor"] }),
    );
    const page = `/admin/staff/${sam.id}`;
    const year = new Date().getFullYear() + 1;
    await post(`${page}/role`, { role: ["editor"], ends: `${year}-03-31` });
    const ends = () => broker.staff.find(ownerPrincipal).find((p) => p.id === sam.id)?.endsAt;
    // They can work to the end of that day, where the site is.
    expect(ends()).toBe(new Date(`${year}-03-31T23:59:59.999`).toISOString());
    expect((await get(`${page}/access`)).text).toContain(`value="${year}-03-31"`);
    expect((await get("/admin/staff")).text).toContain(`Until Mar 31, ${year}`);
    await post(`${page}/pause`, {});
    expect((await get("/admin/staff")).text).toContain("Paused");
    expect((await get("/admin/review")).text).toMatch(/Can.{1,6}t get in now/);
    await post(`${page}/unpause`, {});
    await post(`${page}/role`, { role: ["editor"], ends: "" });
    expect(ends()).toBeNull();
    await post("/admin/review", {});
    expect((await get("/admin/review")).text).toContain("Last reviewed");
  });

  it("filters lists and confirms bulk actions before running them", async () => {
    const a = broker.createDraft(ownerPrincipal, "posts", { title: "Alpha", slug: "alpha" });
    const b = broker.createDraft(ownerPrincipal, "posts", { title: "Beta", slug: "beta" });
    const list = (await get("/admin/content/posts?q=alp")).text;
    expect(list).toContain("Alpha");
    expect(list).not.toContain(">Beta<");
    expect(list).toContain("1 item");

    const ask = await post("/admin/bulk/posts", { action: "publish", ids: [a.id, b.id] });
    expect(await ask.text()).toContain("Publish 2 posts?");
    expect(broker.get(ownerPrincipal, a.id, { drafts: true }).status).toBe("draft");

    await post("/admin/bulk/posts", { action: "publish", ids: [a.id, b.id], confirm: "yes" });
    expect(broker.get(ownerPrincipal, a.id).status).toBe("published");
    expect(broker.get(ownerPrincipal, b.id).status).toBe("published");
    expect((await get("/admin/content/posts?status=live")).text).toContain("2 items");
    for (let i = 0; i < 55; i++)
      broker.createDraft(ownerPrincipal, "posts", { title: `Many ${i}`, slug: `many-${i}` });
    const first = (await get("/admin/content/posts?q=many")).text;
    expect(first).toContain("55 items, showing 50");
    expect(first).toContain('href="/admin/content/posts?q=many&amp;shown=100#n51">Load 5 more</a>');
    const more = (await get("/admin/content/posts?q=many&shown=100")).text;
    expect(more).toContain('id="n55"');
    expect(more).not.toContain("Load");
    await post("/admin/bulk/posts", { action: "trash", ids: [b.id], confirm: "yes" });
    expect((await get("/admin/content/posts?q=beta")).text).toContain("Nothing matches");
  });

  it("filters posts by category and keeps the filter in the chips and bulk changes", async () => {
    const cat = broker.createDraft(ownerPrincipal, "categories", {
      name: "Rivers",
      slug: "rivers",
    });
    const make = (title: string, categories: string[]) =>
      broker.createDraft(ownerPrincipal, "posts", { title, slug: title.toLowerCase(), categories });
    const wet = make("Wetpost", [cat.id]);
    make("Drypost", []);
    const { text } = await get(`/admin/content/posts?in_categories=${cat.id}`);
    expect(text).toContain("All categories");
    expect(text).toContain("Wetpost");
    expect(text).not.toContain("Drypost");
    expect(text).toContain(`href="/admin/content/posts?in_categories=${cat.id}&amp;status=draft"`);
    expect((await get("/admin/content/posts?in_categories=none")).text).not.toContain("Wetpost");
    const done = await post("/admin/bulk/posts", {
      action: "publish",
      ids: wet.id,
      confirm: "yes",
      view: `in_categories=${cat.id}`,
    });
    expect(done.headers.get("location")).toContain(`?in_categories=${cat.id}&done=bulk`);
  });

  it("puts what a post links to in its Links section", async () => {
    broker.createDraft(ownerPrincipal, "categories", { name: "Lakes", slug: "lakes" });
    broker.createDraft(ownerPrincipal, "tags", { name: "Summer", slug: "summer" });
    const { text } = await get("/admin/new/posts");
    const links = text.slice(text.indexOf("<h3>Links</h3>"));
    expect(links).toContain('name="categories"');
    expect(links.slice(0, links.indexOf("</section>"))).toContain('name="tags"');
  });

  it("shows what links to an item, and opens the list of them", async () => {
    const cat = broker.createDraft(ownerPrincipal, "categories", { name: "Lakes", slug: "lakes" });
    const page = async () => (await get(`/admin/edit/${cat.id}`)).text;
    expect(await page()).not.toContain("What links here");
    for (const title of ["Firstlake", "Secondlake"])
      broker.createDraft(ownerPrincipal, "posts", {
        title,
        slug: title.toLowerCase(),
        categories: [cat.id],
      });
    const text = await page();
    expect(text).toContain("What links here");
    expect(text).toContain(
      `href="/admin/content/posts?in_categories=${cat.id}">2 posts</a> have it in categories.`,
    );
  });

  it("filters and sorts by any field in the panel, and leaves out what it can't read", async () => {
    const pages = broker.fields.create(ownerPrincipal, "posts", f.number({ label: "Pages" }));
    const kind = broker.fields.create(
      ownerPrincipal,
      "posts",
      f.choice({ short: "Short", long: "Long" }, { label: "Length" }),
    );
    const make = (title: string, data: Record<string, unknown>) =>
      broker.createDraft(ownerPrincipal, "posts", { title, slug: title.toLowerCase(), ...data });
    make("Tinybook", { [pages]: 40, [kind]: "short" });
    make("Hugebook", { [pages]: 900, [kind]: "long" });
    const all = (await get("/admin/content/posts")).text;
    expect(all).toContain("Filter and sort");
    expect(all).toContain(`name="from_${pages}"`);
    expect(all).toContain(`name="is_${kind}"`);
    const long = (await get(`/admin/content/posts?is_${kind}=long`)).text;
    expect(long).toContain("Hugebook");
    expect(long).not.toContain("Tinybook");
    const small = (await get(`/admin/content/posts?to_${pages}=100`)).text;
    expect(small).toContain("Tinybook");
    expect(small).not.toContain("Hugebook");
    const sorted = (await get(`/admin/content/posts?sort=f:${pages}&dir=desc`)).text;
    expect(sorted.indexOf("Hugebook")).toBeLessThan(sorted.indexOf("Tinybook"));
    // What isn't a number or one of the choices is left out, not an error.
    expect((await get(`/admin/content/posts?from_${pages}=lots&is_${kind}=huge`)).status).toBe(200);
  });

  it("changes a title and categories in the list, live at once unless something waits", async () => {
    const cat = broker.createDraft(ownerPrincipal, "categories", {
      name: "Rivers",
      slug: "rivers",
    });
    broker.publish(ownerPrincipal, cat.id);
    const doc = broker.createDraft(ownerPrincipal, "posts", { title: "Rivrs", slug: "rivers" });
    const open = async (id = doc.id) => (await get(`/admin/content/posts?q=riv&edit=${id}`)).text;
    const save = async (title: string, fields: Record<string, string> = {}) => {
      const version = /name="_version" value="([^"]+)"/.exec(await open())?.[1] ?? "";
      return post(`/admin/quick/${doc.id}`, { title, _version: version, view: "q=riv", ...fields });
    };
    expect((await get("/admin/content/posts")).text).toContain("Quick edit");
    expect(await open()).toContain(">Save</button>");
    // Only what can be changed here: the long text isn't sent, so it can't be emptied either.
    expect(await open()).not.toContain('name="body"');
    const saved = await save("Rivers", { categories: cat.id });
    expect(saved.headers.get("location")).toBe("/admin/content/posts?q=riv&done=updated");
    const now = () => broker.get(ownerPrincipal, doc.id, { drafts: true });
    expect(now()).toMatchObject({
      status: "draft",
      data: { title: "Rivers", categories: [cat.id] },
    });

    broker.publish(ownerPrincipal, doc.id);
    expect(await open()).toContain(">Save and publish</button>");
    await save("Two rivers", { categories: cat.id });
    expect(broker.get(ownerPrincipal, doc.id).data.title).toBe("Two rivers");
    // Saving it as it was makes no version.
    const version = now().versionId;
    await save("Two rivers", { categories: cat.id });
    expect(now().versionId).toBe(version);

    broker.updateDraft(ownerPrincipal, doc.id, { excerpt: "Later" }, { baseVersionId: version });
    expect(await open()).toContain("waits with them");
    const waits = await save("Three rivers", { categories: cat.id });
    expect(waits.headers.get("location")).toContain("done=quickWaiting");
    expect(broker.get(ownerPrincipal, doc.id).data.title).toBe("Two rivers");
    // Someone else saved it in the meantime.
    const late = await post(`/admin/quick/${doc.id}`, { title: "Old", _version: version });
    expect(late.status).toBe(409);
  });

  it("shows what each item is filed under, and updates after a bulk change", async () => {
    const cat = broker.createDraft(ownerPrincipal, "categories", {
      name: "Rivers & lakes",
      slug: "r",
    });
    const gone = broker.createDraft(ownerPrincipal, "categories", { name: "Old", slug: "old" });
    broker.createDraft(ownerPrincipal, "posts", {
      title: "Filed",
      slug: "filed",
      categories: [cat.id, gone.id],
    });
    const bare = broker.createDraft(ownerPrincipal, "posts", { title: "Bare", slug: "bare" });
    const cell = async (title: string) => {
      const rows = (await get("/admin/content/posts")).text.split("<tr ");
      return /<td class="filed.*?<\/td>/s.exec(
        rows.find((r) => r.includes(`>${title}</a>`)) ?? "",
      )?.[0];
    };
    expect((await get("/admin/content/posts")).text).toContain("<th>Categories</th>");
    expect(await cell("Filed")).toContain("Rivers &amp; lakes");
    expect(await cell("Filed")).toContain(`in_categories=${cat.id}`);
    expect(await cell("Bare")).toContain("None");
    await post("/admin/bulk/posts", {
      action: "add:categories",
      to_categories: cat.id,
      ids: [bare.id],
      confirm: "yes",
    });
    expect(await cell("Bare")).toContain("Rivers &amp; lakes");
    // Someone who can't see a draft category is told there's something there, not its name.
    broker.publish(ownerPrincipal, cat.id);
    const role = broker.roles.create(ownerPrincipal, {
      name: "Post helper",
      permissions: [{ can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: true }],
    }).id;
    const invite = broker.invites.create(ownerPrincipal, { name: "Kit", roles: [role] });
    const kit = broker.invites.accept(invite, { name: "Kit" });
    const res = await app.request("/admin/content/posts", {
      headers: { cookie: `cf_session=${kit.session}` },
    });
    const text = await res.text();
    expect(text).toContain("1 not available");
    expect(text).toContain("Rivers &amp; lakes");
    expect(text).not.toContain(">Old<");
    // Types that aren't filed under anything get no extra columns.
    expect((await get("/admin/content/categories")).text).not.toContain('class="filed');
  });

  it("says where an empty list's choices come from", async () => {
    const empty = (await get("/admin/new/posts")).text;
    expect(empty).toContain("No tags to pick from yet.");
    expect(empty).toContain('href="/admin/new/tags"');
    broker.createDraft(ownerPrincipal, "tags", { name: "Robin", slug: "robin" });
    const full = (await get("/admin/new/posts")).text;
    expect(full).not.toContain("No tags to pick from yet.");
    expect(full).toContain("Robin");
  });

  it("changes who a post is by, one at a time or many", async () => {
    const by = broker.staff.create(ownerPrincipal, { name: "Robin" }).id;
    const { id } = broker.createDraft(ownerPrincipal, "posts", { title: "Figs", slug: "figs" });
    const of = () => broker.get(ownerPrincipal, id, { drafts: true });
    const save = (path: string, to: string, was: string) =>
      post(`/admin/${path}/posts`, {
        _id: id,
        _version: of().versionId,
        title: "Figs",
        slug: "figs",
        _author: to,
        _author_was: was,
      });
    expect((await get(`/admin/edit/${id}`)).text).toMatch(/<option value="[^"]+" >Robin<\/option>/);
    await save("autosave", by, ownerPrincipal.id);
    expect(of().createdBy).toBe(ownerPrincipal.id);
    await save("save", by, ownerPrincipal.id);
    expect(of().createdBy).toBe(by);
    // A page left open doesn't undo what someone changed since.
    await save("save", ownerPrincipal.id, ownerPrincipal.id);
    expect(of().createdBy).toBe(by);

    const give = { action: "give:author", to_author: ownerPrincipal.id, ids: [id] };
    const ask = await (await post("/admin/bulk/posts", give)).text();
    expect(ask).toContain("the author of 1 post?");
    await post("/admin/bulk/posts", { ...give, confirm: "yes" });
    expect(of().createdBy).toBe(ownerPrincipal.id);

    broker.sharing.setAuthor(ownerPrincipal, id, by);
    broker.staff.remove(ownerPrincipal, by);
    expect((await get(`/admin/edit/${id}`)).text).toContain("Robin (left)");
  });

  it("adds and removes a category on many posts, without publishing anything else", async () => {
    const cat = broker.createDraft(ownerPrincipal, "categories", {
      name: "Rivers",
      slug: "rivers",
    });
    const other = broker.createDraft(ownerPrincipal, "categories", {
      name: "Hills",
      slug: "hills",
    });
    const make = (title: string) =>
      broker.createDraft(ownerPrincipal, "posts", {
        title,
        slug: title.toLowerCase(),
        categories: [other.id],
      });
    const live = make("Live");
    broker.publish(ownerPrincipal, live.id);
    const changed = make("Changed");
    broker.publish(ownerPrincipal, changed.id);
    broker.updateDraft(
      ownerPrincipal,
      changed.id,
      { title: "Not yet" },
      { baseVersionId: broker.get(ownerPrincipal, changed.id).versionId },
    );
    const draft = make("Draft");
    const ids = [live.id, changed.id, draft.id];
    const of = (id: string) => broker.get(ownerPrincipal, id, { drafts: true });

    expect((await get("/admin/content/posts")).text).toContain("Add category");
    const ask = await (
      await post("/admin/bulk/posts", { action: "add:categories", to_categories: cat.id, ids })
    ).text();
    expect(ask).toContain("Add Rivers to 3 posts?");
    expect(of(live.id).data.categories).toEqual([other.id]);

    const run = (action: string, to: string) =>
      post("/admin/bulk/posts", { action, to_categories: to, ids, confirm: "yes" });
    expect((await run("add:categories", cat.id)).headers.get("location")).toContain("bulkWaiting");
    for (const id of ids) expect(of(id).data.categories).toEqual([other.id, cat.id]);
    expect(of(live.id).status).toBe("published");
    expect(of(changed.id).status).toBe("published_with_changes");
    expect(broker.get(ownerPrincipal, changed.id).data.title).toBe("Changed");
    expect(of(draft.id).status).toBe("draft");

    // Again changes nothing, and something that can't be picked is ignored.
    const before = broker.history.find(ownerPrincipal, live.id).length;
    await run("add:categories", cat.id);
    await run("add:categories", live.id);
    await run("add:title", cat.id);
    expect(broker.history.find(ownerPrincipal, live.id)).toHaveLength(before);

    await run("remove:categories", other.id);
    for (const id of ids) expect(of(id).data.categories).toEqual([cat.id]);
  });

  it("names authors in lists and filters by them", async () => {
    const jane = broker.staff.create(ownerPrincipal, { name: "Jane Roe" }).id;
    broker.createDraft(ownerPrincipal, "posts", { title: "Byjane", slug: "bj" }, { by: jane });
    broker.createDraft(ownerPrincipal, "posts", { title: "Byme", slug: "bm" });
    const all = (await get("/admin/content/posts")).text;
    expect(all).toContain(">Jane Roe</td>");
    const { text } = await get(`/admin/content/posts?author=${jane}`);
    expect(text).toContain("Byjane");
    expect(text).not.toContain("Byme");
    expect(text).toContain(
      `href="/admin/content/posts?author=${encodeURIComponent(jane)}&amp;status=draft"`,
    );
  });

  it("selects everything shown, changes all of it, and returns to the same filtered list", async () => {
    const ids = Array.from(
      { length: 230 },
      (_, i) =>
        broker.createDraft(ownerPrincipal, "posts", { title: `Lot ${i}`, slug: `lot-${i}` }).id,
    );
    const list = (await get("/admin/content/posts?q=lot&shown=250")).text;
    expect(list).toContain("Select all 230 shown");
    expect(list).toContain('name="view" value="q=lot&amp;shown=250"');
    const done = await post("/admin/bulk/posts", {
      action: "publish",
      ids,
      confirm: "yes",
      view: "q=lot&shown=250&done=x&evil=1",
    });
    expect(done.headers.get("location")).toBe("/admin/content/posts?q=lot&shown=250&done=bulk");
    expect(ids.every((id) => broker.get(ownerPrincipal, id).status === "published")).toBe(true);
  });

  it("groups pages into task-based areas and keeps what a plugin manages out of Content", async () => {
    broker.pluginKinds.set({
      newsletter_subscriber: {
        managedBy: "plugin",
        fields: { email: { kind: "text" } },
      } as never,
    });
    const home = (await get("/admin")).text;
    const bar = home.slice(home.indexOf('<nav aria-label="Admin">'), home.indexOf("</nav>"));
    for (const area of [
      "Home",
      "Content",
      "Design",
      "Plugins",
      "Staff",
      "Settings",
      "Site health",
    ]) {
      expect(bar).toContain(`>${area}</a>`);
    }
    expect(bar).not.toContain("Newsletter");
    const content = (await get("/admin/area/content")).text;
    expect(content).toContain("Posts");
    expect(content).not.toContain("Newsletter");
    const postsPage = (await get("/admin/content/posts")).text;
    expect(postsPage).toContain('href="/admin/area/content" aria-current="page"');
    expect(postsPage).toContain('<div class="subnav" role="group" aria-label="Content">');
    expect((await get("/admin/plugins")).text).toContain("Newsletter subscribers");
    expect((await get("/admin/claude")).text).not.toContain('value="newsletter_subscriber"');
    expect(content).toContain('href="/admin/content/menus"');
    // Design is one Theme page; its settings open from there, not from a menu item of their own.
    expect(postsPage).not.toContain("Theme options");
    expect((await get("/admin/content/menus")).text).toContain(
      'href="/admin/area/content" aria-current="page"',
    );
    expect((await get("/admin/area/nope")).status).toBe(404);
  });

  it("Home lists what needs attention, each with a fix, or says all good", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-admin-home-"));
    let time = new Date("2026-03-01T12:00:00Z");
    broker = new Broker({
      db: openDatabase(join(dir, "site.db")),
      backupDir: join(dir, "backups"),
      clock: () => time,
    });
    broker.backups.create(ownerPrincipal, "manual");
    const plugin = {
      plugin: { info: { name: "newsletter" } },
      state: {
        name: "newsletter",
        status: "disabled",
        approved: [],
        failures: 3,
        lastError: "Timed out",
      },
      unapproved: [],
      asks: [],
    };
    app = new Hono();
    mountAdmin(app, {
      broker,
      secret: "s",
      agentId: agent.id,
      clock: () => time.getTime(),
      version: "9.8.7",
      plugins: { find: () => [plugin], status: () => plugin, widgets: { find: () => [] } } as never,
    });
    await signIn();
    const fresh = (await get("/admin")).text;
    expect(fresh).toContain("newsletter turned itself off");
    expect(fresh).toContain('href="/admin/plugins"');
    expect(fresh).not.toContain("days old");

    time = new Date("2026-03-04T12:00:00Z");
    await signIn();
    const stale = (await get("/admin")).text;
    expect(stale).toContain("The last backup is 3 days old.");
    expect(stale).toContain('action="/admin/backups/now"');
    const health = (await get("/admin/area/health")).text;
    expect(health).toContain("1 off");
    expect(health).toContain("<dt>ContentFlurry</dt><dd>9.8.7</dd>");

    // A site that makes no backups, such as a copy in the demo, isn't told to make one.
    app = new Hono();
    mountAdmin(app, {
      broker,
      secret: "s",
      agentId: agent.id,
      clock: () => time.getTime(),
      backups: false,
    });
    await signIn();
    const noBackups = (await get("/admin")).text;
    expect(noBackups).not.toContain("days old");
    expect(noBackups).not.toContain("Last backup");
    app = new Hono();
    mountAdmin(app, {
      broker,
      secret: "s",
      agentId: agent.id,
      clock: () => time.getTime(),
      plugins: { find: () => [plugin], status: () => plugin, widgets: { find: () => [] } } as never,
    });
    await signIn();

    plugin.state.status = "active";
    plugin.state.lastError = null as never;
    broker.backups.create(ownerPrincipal, "manual");
    const draft = broker.createDraft(agent, "posts", { title: "From Claude", slug: "c" });
    const home = (await get("/admin")).text;
    expect(home).not.toContain("turned itself off");
    expect(home).toContain("Waiting for review (1)");
    broker.schedule.publishAt(ownerPrincipal, draft.id, new Date("2026-03-05T12:00:00Z"));
    const later = (await get("/admin")).text;
    expect(later).toContain("Waiting for review (0)");
    expect(later).toContain("Coming up");
  });

  it("backs up and restores only after the owner confirms", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-admin-backup-"));
    broker = new Broker({
      db: openDatabase(join(dir, "site.db")),
      backupDir: join(dir, "backups"),
    });
    app = new Hono();
    mountAdmin(app, { broker, secret: "s", agentId: agent.id });
    await signIn();
    const d = broker.createDraft(ownerPrincipal, "posts", { title: "Before", slug: "b" });
    expect((await post("/admin/backups/now", {})).status).toBe(302);
    const [backup] = broker.backups.find(ownerPrincipal);
    expect((await get("/admin/backups")).text).toContain("Made by you");
    broker.updateDraft(ownerPrincipal, d.id, { title: "After" }, { baseVersionId: d.versionId });

    await post("/admin/backups/restore", { name: backup?.name ?? "" });
    expect(broker.get(ownerPrincipal, d.id, { drafts: true }).data.title).toBe("After");
    const done = await post("/admin/backups/restore", { name: backup?.name ?? "", confirm: "yes" });
    expect(broker.get(ownerPrincipal, d.id, { drafts: true }).data.title).toBe("Before");
    const said = (await get(done.headers.get("location") ?? "")).text;
    expect(said).toContain("Your site is restored");
    // Undoing it from there brings back what was there before.
    const undo = /name="name" value="([^"]+)"/.exec(said)?.[1] ?? "";
    await post("/admin/backups/restore", { name: undo, confirm: "yes" });
    expect(broker.get(ownerPrincipal, d.id, { drafts: true }).data.title).toBe("After");
    expect((await get("/admin/backups/restored?name=<b>x")).status).toBe(302);
    expect((await post("/admin/backups/restore", { name: "../x", confirm: "yes" })).status).toBe(
      404,
    );
  });

  it("requires sign-in and sets a strict CSP", async () => {
    const res = await app.request("/admin");
    expect(res.status).toBe(401);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    const fresh = await app.request("/admin/content/posts");
    expect(fresh.status).toBe(401);
  });

  it("lands on the page a sign-in link names, but only inside the admin", async () => {
    const to = async (next: string) => {
      const link = new URL(createLoginLink("s", "http://localhost", Date.now(), next));
      return (await app.request(link.pathname + link.search)).headers.get("location");
    };
    expect(await to("/admin/import")).toBe("/admin/import");
    expect(await to("https://evil.example/admin")).toBe("/admin");
    expect(await to("//evil.example")).toBe("/admin");
    expect(await to("/admin/../x")).toBe("/admin");
  });

  it("shows the import form and reports bad addresses plainly", async () => {
    const page = await get("/admin/import");
    expect(page.text).toContain("Import from WordPress");
    expect(page.text).toContain('name="_csrf"');
    const res = await post("/admin/import", { url: "http://127.0.0.1/", publish: "1" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("private network");
  });

  it("makes a file for WordPress, says what to do with it, and notes the download", async () => {
    expect((await get("/admin/export")).text).toContain('value="http://localhost"');
    const page = await (await post("/admin/export", { address: "https://a.example" })).text();
    expect(page).toContain("Your file is ready");
    expect(page).toContain("%postname%");
    const file = await post("/admin/export/file", { address: "https://a.example" });
    expect(file.headers.get("content-disposition")).toContain("for-wordpress.xml");
    expect(await file.text()).toContain("<wp:base_site_url>https://a.example</wp:base_site_url>");
    expect((await get("/admin/activity")).text).toContain("content for WordPress");
    const wrong = await post("/admin/export", { address: "my site" });
    expect(await wrong.text()).toContain("isn&#39;t a web address");
  });

  it("imports an export file someone chose, and says what's wrong with another", async () => {
    const { text } = await get("/admin/import");
    const send = async (name: string, content: string) => {
      const body = new FormData();
      body.append("_csrf", /name="_csrf" value="([^"]+)"/.exec(text)?.[1] ?? "");
      body.append("comments", "1");
      body.append("files", new File([content], name, { type: "text/xml" }));
      const res = await app.request("/admin/import", { method: "POST", headers: { cookie }, body });
      return { status: res.status, text: await res.text() };
    };
    const wrong = await send("posts.csv", "id,title");
    expect(wrong.status).toBe(400);
    expect(wrong.text).toContain("posts.csv can&#39;t be imported: it&#39;s a spreadsheet");
    expect(wrong.text).toContain("Tools → Export");
    const done = await send(
      "old.xml",
      `<?xml version="1.0"?><rss xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Old</title><wp:base_blog_url>https://old.invalid</wp:base_blog_url>
      <item><title>Half done</title><content:encoded>Text</content:encoded><wp:post_id>3</wp:post_id><wp:status>draft</wp:status><wp:post_type>post</wp:post_type></item></channel></rss>`,
    );
    expect(done.status).toBe(200);
    expect(done.text).toContain("1 not finished");
    const made = { query: { slug: "half-done" }, drafts: true };
    expect(broker.find(ownerPrincipal, "posts", made)[0]?.status).toBe("draft");
  });

  it("asks who wrote the old site's posts before copying anything", async () => {
    const jo = broker.staff.create(ownerPrincipal, { name: "Jo" }).id;
    const csrf = /name="_csrf" value="([^"]+)"/.exec((await get("/admin/import")).text)?.[1] ?? "";
    const item = (id: number, by: string) =>
      `<item><title>${by} ${id}</title><dc:creator>${by}</dc:creator><content:encoded>Text</content:encoded><wp:post_id>${id}</wp:post_id><wp:status>draft</wp:status><wp:post_type>post</wp:post_type></item>`;
    const person = (id: number, login: string, name: string) =>
      `<wp:author><wp:author_id>${id}</wp:author_id><wp:author_login>${login}</wp:author_login><wp:author_display_name>${name}</wp:author_display_name></wp:author>`;
    const body = new FormData();
    body.append("_csrf", csrf);
    body.append(
      "files",
      new File(
        [
          `<?xml version="1.0"?><rss xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Old</title><wp:base_blog_url>https://old.invalid</wp:base_blog_url>
          ${person(4, "al", "Al Old")}${person(5, "jo", "Jo")}${person(6, "me", "Boss")}${item(1, "al")}${item(2, "al")}${item(3, "jo")}${item(7, "me")}</channel></rss>`,
        ],
        "old.xml",
      ),
    );
    const asked = await app.request("/admin/import", { method: "POST", headers: { cookie }, body });
    const text = await asked.text();
    expect(text).toContain("Who wrote these?");
    expect(text).toContain("2 posts and pages, such as “al 1”");
    expect(text).toContain(`<option value="${jo}" selected>Jo</option>`);
    const find = (slug: string) =>
      broker.find(ownerPrincipal, "posts", { query: { slug }, drafts: true })[0];
    expect(find("al-1")).toBeUndefined();
    const send = (kept: string) =>
      post("/admin/import", {
        _kept: kept,
        writer_4: "new",
        writer_5: jo,
        writer_6: ownerPrincipal.id,
      });
    const kept = /name="_kept" value="([^"]+)"/.exec(text)?.[1] ?? "";
    expect(await (await send(kept)).text()).toContain("4 added");
    const al = broker.staff.find(ownerPrincipal).find((p) => p.name === "Al Old");
    expect(al).toMatchObject({ allRoles: ["writer"], sessions: [] });
    expect(["al-1", "al-2", "jo-3", "me-7"].map((slug) => find(slug)?.createdBy)).toEqual([
      al?.id,
      al?.id,
      jo,
      ownerPrincipal.id,
    ]);
    expect(broker.staff.byline(String(al?.id))).toBe("Al Old");
    // It works once.
    const again = await send(kept);
    expect(again.status).toBe(400);
    expect(await again.text()).toContain("Start the import again");
  });

  it("asks where the old site's custom fields go", async () => {
    const csrf = /name="_csrf" value="([^"]+)"/.exec((await get("/admin/import")).text)?.[1] ?? "";
    const body = new FormData();
    body.append("_csrf", csrf);
    body.append(
      "files",
      new File(
        [
          `<?xml version="1.0"?><rss xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Old</title><wp:base_blog_url>https://old.invalid</wp:base_blog_url>
          <item><title>One</title><content:encoded>Text</content:encoded><wp:post_id>1</wp:post_id><wp:status>draft</wp:status><wp:post_type>post</wp:post_type>
          <category domain="mood" nicename="calm">Calm</category>
          ${[
            ["pages", "12"],
            ["excerpt", "Brief"],
            ["wp_seen", "3"],
            ["_post_hearts", "41"],
            ["_love_letter", "Dear"],
          ]
            .map(
              ([k, v]) =>
                `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value>${v}</wp:meta_value></wp:postmeta>`,
            )
            .join("")}</item></channel></rss>`,
        ],
        "old.xml",
      ),
    );
    const asked = await app.request("/admin/import", { method: "POST", headers: { cookie }, body });
    const text = await asked.text();
    expect(text).toContain("Where do your custom fields go?");
    expect(text).toContain('<option value="new:number" selected>New: Number</option>');
    expect(text).toContain('<option value="into:excerpt" selected>Excerpt</option>');
    expect(text).toContain("1 more that looks like a plugin");
    expect(text).toContain(
      '<option value="event:reactions/hearts" selected>Hearts in the Reactions plugin</option>',
    );
    expect(text).not.toContain("_love_letter");
    expect(text).toContain(
      '<option value="link" selected>A new content type, with 1 item to choose from</option>',
    );
    const at = /name="field_(\d)" value="mood"/.exec(text)?.[1];
    const kept = /name="_kept" value="([^"]+)"/.exec(text)?.[1] ?? "";
    const refused = await (
      await post("/admin/import", {
        _kept: kept,
        fields: "1",
        [`field_${at}`]: "mood",
        [`to_${at}`]: "link",
        [`fieldname_${at}`]: "Post",
      })
    ).text();
    expect(refused).toContain("That name can't be used: there is already one called “Post”.");
    expect(refused).toContain('value="Post"');
    const done = await post("/admin/import", {
      _kept: /name="_kept" value="([^"]+)"/.exec(refused)?.[1] ?? "",
      fields: "1",
      field_9: "mood",
      to_9: "link",
      fieldname_9: "Mood",
      field_0: "pages",
      to_0: "new:number",
      field_1: "excerpt",
      to_1: "into:excerpt",
      field_2: "wp_seen",
      to_2: "",
      field_3: "_post_hearts",
      to_3: "event:reactions/hearts",
    });
    const report = await done.text();
    expect(report).toContain("1 added");
    expect(report).toContain("“Post hearts” came over: 41 on one item.");
    expect(
      broker.find(ownerPrincipal, "posts", { query: { slug: "one" }, drafts: true })[0]?.data,
    ).toMatchObject({ pages: 12, excerpt: "Brief", mood: [expect.any(String)] });
  });

  it("rejects an expired or reused sign-in link", async () => {
    const link = new URL(createLoginLink("s", "http://localhost", Date.now() - 11 * 60_000));
    expect((await app.request(link.pathname + link.search)).status).toBe(403);
    const once = new URL(createLoginLink("s", "http://localhost"));
    await app.request(once.pathname + once.search);
    expect((await app.request(once.pathname + once.search)).status).toBe(403);
  });

  it("shows Claude's drafts for review and publishes them", async () => {
    const d = broker.createDraft(agent, "posts", { title: "From Claude", slug: "from-claude" });
    const home = await get("/admin");
    expect(home.text).toContain("Waiting for review (1)");
    expect(home.text).toContain("Claude");
    const res = await post(`/admin/publish/${d.id}`, {});
    expect(res.status).toBe(302);
    expect(broker.get(ownerPrincipal, d.id).status).toBe("published");
  });

  it("schedules a draft to publish later and cancels it", async () => {
    const d = broker.createDraft(ownerPrincipal, "posts", { title: "Later", slug: "later" });
    expect((await get(`/admin/edit/${d.id}`)).text).toContain('name="publish_at"');
    const at = new Date(Date.now() + 3_600_000);
    const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 16);
    expect((await post(`/admin/schedule/${d.id}`, { publish_at: local })).status).toBe(302);
    expect(broker.schedule.of(ownerPrincipal, d.id)?.publishAt.slice(0, 16)).toBe(
      at.toISOString().slice(0, 16),
    );
    const edit = (await get(`/admin/edit/${d.id}`)).text;
    expect(edit).toContain("Cancel scheduled publish");
    expect(edit).toContain("including your save from");
    await post(`/admin/unschedule/${d.id}`, {});
    expect(broker.schedule.of(ownerPrincipal, d.id)).toBeNull();
    expect((await post(`/admin/schedule/${d.id}`, { publish_at: "2000-01-01T00:00" })).status).toBe(
      422,
    );
  });

  it("draws text, number, dropdown, checkbox and image settings, and saves what fits", async () => {
    const page = (await get("/admin/new/design")).text;
    expect(page).toContain('name="opt_latestTitle" value="Latest articles"');
    expect(page).toMatch(
      /type="number" id="f-opt_latestCount" name="opt_latestCount" value="9" min="3" max="24" step="3"/,
    );
    expect(page).toContain('type="radio" name="opt_topicsOrder" value="count" checked');
    expect(page).toContain('name="opt_footerShows" value="menu" checked');
    expect(page).toContain('<textarea id="f-opt_footerNote" name="opt_footerNote"');
    expect(page).toContain("<legend>Image for a lead story without one</legend>");

    await post("/admin/save/design", {
      opt_latestTitle: "Recent writing",
      opt_latestCount: "13",
      opt_topicsOrder: "name",
      opt_footerShows: ["", "copyright"],
      opt_footerNote: "Write to me any time.",
      opt_fallbackImage: "",
    });
    const saved = broker.find(ownerPrincipal, "design", { drafts: true, limit: 1 })[0];
    expect(
      (saved?.data.themeSettings as Record<string, Record<string, unknown>>)?.site,
    ).toMatchObject({
      latestTitle: "Recent writing",
      latestCount: 12,
      topicsOrder: "name",
      footerShows: ["copyright"],
      footerNote: "Write to me any time.",
      fallbackImage: "",
    });
  });

  it("marks list fields such as categories for the searchable picker, keeping a plain select", async () => {
    const cat = broker.createDraft(ownerPrincipal, "categories", {
      name: "Garden",
      slug: "garden",
    });
    const page = (await get("/admin/new/posts")).text;
    expect(page).toMatch(/<select id="f-categories" name="categories" data-picker multiple>/);
    expect(page).toContain(`<option value="${cat.id}" >Garden</option>`);

    // Chosen categories come first, in the order they were saved.
    const other = broker.createDraft(ownerPrincipal, "categories", {
      name: "Kitchen",
      slug: "kitchen",
    });
    const post = broker.createDraft(ownerPrincipal, "posts", {
      title: "Ordered",
      slug: "ordered",
      categories: [other.id, cat.id],
    });
    const edit = (await get(`/admin/edit/${post.id}`)).text;
    expect(edit.indexOf(`value="${other.id}" selected`)).toBeLessThan(
      edit.indexOf(`value="${cat.id}" selected`),
    );
  });

  it("groups the site's settings, and reads dates where the site is", async () => {
    const made = await post("/admin/save/branding", {
      _id: "",
      _version: "",
      title: "Mine",
      timezone: "America/Chicago",
      _then: "publish",
    });
    expect(made.status).toBe(302);
    const site = broker.find(ownerPrincipal, "branding", { limit: 1 })[0];
    const page = (await get(`/admin/edit/${site?.id}`)).text;
    for (const heading of ["Dates", "Home page", "Search engines"])
      expect(page).toContain(`<h2 class="field-group">${heading}</h2>`);
    expect(page).toMatch(/<option value="America\/Chicago" selected>Chicago \(UTC−[56]\)/);

    await post("/admin/save/posts", {
      _id: "",
      _version: "",
      title: "Timed",
      slug: "My First Post!",
      publishedAt: "2026-07-01T09:30",
      publishedAt__was: "",
    });
    const timed = broker.find(ownerPrincipal, "posts", {
      query: { slug: "my-first-post" },
      drafts: true,
    })[0];
    expect(timed?.data.publishedAt).toBe("2026-07-01T14:30:00.000Z");
    expect((await get(`/admin/edit/${timed?.id}`)).text).toContain('value="2026-07-01T09:30"');
  });

  it("lists menus in the command palette", async () => {
    const menu = broker.createDraft(ownerPrincipal, "menus", {
      name: "Footer links",
      slug: "footer",
    });
    const found = JSON.parse((await get("/admin/find.json?q=")).text) as {
      actions: { label: string; url: string; group: string }[];
    };
    const menus = found.actions.filter((a) => a.group === "Menus");
    expect(menus).toContainEqual({
      label: "Menus",
      url: "/admin/content/menus",
      group: "Menus",
    });
    expect(menus).toContainEqual({
      label: "Footer links",
      url: `/admin/edit/${menu.id}`,
      group: "Menus",
    });
    expect(menus).toContainEqual({
      label: "New menu",
      url: "/admin/new/menus",
      group: "Menus",
    });
  });

  it("finds screens' content for the command palette, only when signed in", async () => {
    broker.createDraft(ownerPrincipal, "posts", {
      title: "Palette findable",
      slug: "palette-findable",
    });
    const res = await app.request("/admin/find.json?q=findable", { headers: { cookie } });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      actions: { label: string }[];
      docs: { label: string; url: string }[];
    };
    expect(data.actions.map((a) => a.label)).toContain("New post");
    expect(data.docs[0]).toMatchObject({ label: "Palette findable" });
    expect(data.docs[0]?.url).toMatch(/^\/admin\/edit\//);
    const anon = await app.request("/admin/find.json?q=findable");
    expect(anon.status).not.toBe(200);
  });

  it("offers the visual editor, accepts its document, and keeps Markdown as an option", async () => {
    const d = broker.createDraft(ownerPrincipal, "posts", { title: "Visual", slug: "visual" });
    const res = await app.request(`/admin/edit/${d.id}`, { headers: { cookie } });
    expect(res.headers.get("content-security-policy")).toContain("script-src 'self'");
    const page = await res.text();
    expect(page).toContain('<script src="/admin/editor.js" defer></script>');
    expect(page).toContain("data-rich-json=");
    const js = await app.request("/admin/editor.js");
    expect(js.headers.get("content-type")).toContain("javascript");

    const markdown = await app.request(`/admin/edit/${d.id}?markdown`, { headers: { cookie } });
    expect(await markdown.clone().text()).not.toContain("/admin/editor.js");
    expect(await markdown.text()).not.toContain("data-rich-json");

    const body = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Hi" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "A " },
            {
              type: "text",
              text: "link",
              marks: [{ type: "link", attrs: { href: "/a", target: null } }],
            },
          ],
        },
      ],
    };
    await post("/admin/save/posts", {
      _id: d.id,
      _version: d.versionId,
      title: "Visual",
      slug: "visual",
      body: "ignored when the editor's document is sent",
      body__json: JSON.stringify(body),
    });
    const saved = broker.get(ownerPrincipal, d.id, { drafts: true }).data.body;
    expect(JSON.stringify(saved)).toContain('"marks":[{"type":"link","attrs":{"href":"/a"}}]');
    expect((saved as typeof body).content[0]).toEqual(body.content[0]);

    const latest = broker.get(ownerPrincipal, d.id, { drafts: true });
    const bad = await post("/admin/save/posts", {
      _id: d.id,
      _version: latest.versionId,
      title: "Visual",
      slug: "visual",
      body__json: "{not json",
    });
    expect(bad.status).toBe(400);
  });

  it("creates, edits with Markdown, and rolls back", async () => {
    const created = await post("/admin/save/posts", {
      _id: "",
      _version: "",
      title: "Hello",
      slug: "hello",
      body: "Some **bold** text",
    });
    const id = created.headers.get("location")?.split("?")[0]?.split("/").pop() ?? "";
    expect(created.headers.get("location")).toContain("?done=saved");
    const doc = broker.get(ownerPrincipal, id, { drafts: true });
    expect(doc.data.body).toMatchObject({ type: "doc" });
    const edit = await get(`/admin/edit/${id}`);
    expect(edit.text).toContain("Some **bold** text");
    expect(edit.text).toMatch(/href="\/admin\/preview\/[^"]+"[^>]*>Preview</);
    expect(edit.text).toContain(`formaction="/admin/trash/${id}"`);

    await post("/admin/save/posts", {
      _id: id,
      _version: doc.versionId,
      title: "Hello again",
      slug: "hello",
      _then: "publish",
    });
    expect(broker.get(ownerPrincipal, id).data.title).toBe("Hello again");
    const first = broker.history.find(ownerPrincipal, id).at(-1)?.id ?? "";
    await post(`/admin/restore/${id}/${first}`, {});
    await post(`/admin/publish/${id}`, {});
    expect(broker.get(ownerPrincipal, id).data.title).toBe("Hello");
  });

  it("blocks changes without the form token or from another site", async () => {
    const d = broker.createDraft(agent, "posts", { title: "X", slug: "x" });
    expect((await post(`/admin/publish/${d.id}`, {}, false)).status).toBe(403);
    const token = /name="_csrf" value="([^"]+)"/.exec((await get("/admin/claude")).text)?.[1] ?? "";
    const evil = await app.request(`/admin/publish/${d.id}`, {
      method: "POST",
      body: new URLSearchParams({ _csrf: token }),
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://evil.example",
        host: "localhost",
      },
    });
    expect(evil.status).toBe(403);
    expect(broker.get(ownerPrincipal, d.id, { drafts: true }).status).toBe("draft");
  });

  it("escapes content in pages", async () => {
    broker.createDraft(agent, "posts", { title: "<script>alert(1)</script>", slug: "s" });
    const home = await get("/admin");
    expect(home.text).not.toContain("<script>alert(1)</script>");
    expect(home.text).toContain("&lt;script&gt;");
  });

  it("shows errors with a fix", async () => {
    const res = await post("/admin/save/posts", {
      _id: "",
      _version: "",
      title: "",
      slug: "Bad Slug",
    });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("Correct the fields listed above");
  });
  it("changes where posts live, and explains an address it can't use", async () => {
    const hi = broker.createDraft(ownerPrincipal, "posts", { title: "Hi", slug: "hi" });
    broker.publish(ownerPrincipal, hi.id);
    const page = await get("/admin/addresses");
    expect(page.text).toContain("/blog/hi</code>");
    expect(page.text).toContain('<label for="at-categories">Categories</label>');
    const send = (value: string) => post("/admin/addresses", { posts: value });
    const refused = await send("admin");
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("ContentFlurry uses that address itself");
    expect((await send("articles")).headers.get("location")).toBe("/admin/addresses?moved=1");
    expect((await get("/admin/addresses")).text).toContain("/articles/hi</code>");
  });
  it("compares a page with the imported site's old address side by side", async () => {
    const empty = await get("/admin/compare");
    expect(empty.text).toContain("Import a site first");
    const post = broker.createDraft(ownerPrincipal, "posts", { title: "Hi", slug: "hi" });
    broker.publish(ownerPrincipal, post.id);
    broker.imports.record(ownerPrincipal, "wordpress:old.example", "post:1", post.id);
    broker.redirects.save(ownerPrincipal, "/2020/hi/", "/blog/hi");
    const page = await get("/admin/compare?path=%2Fblog%2Fhi");
    expect(page.text).toContain('src="https://old.example/2020/hi/"');
    expect(page.text).toContain('src="/blog/hi"');
    expect(page.headers.get("content-security-policy")).toContain("frame-src 'self' https:");
    const odd = await get("/admin/compare?path=%2F%2Fevil.example");
    expect(odd.text).toContain('src="https://old.example/"');
    expect((await get("/admin")).headers.get("content-security-policy")).not.toContain("frame-src");
  });
});

describe("roles page", () => {
  const permit = (role: string, fields: Record<string, string | string[]>) =>
    post("/admin/roles/permission", { role, whose: "any", ...fields });
  const named = (name: string) => broker.roles.find(ownerPrincipal).find((r) => r.name === name);

  it("makes a role, opens content a permission at a time, and offers it when inviting", async () => {
    const made = await post("/admin/roles/save", { name: "Book editor", description: "" });
    const at = made.headers.get("location") ?? "";
    expect((await get(at)).text).toContain("No content yet.");
    const id = named("Book editor")?.id ?? "";
    await permit(id, {
      table: ["posts", "pages"],
      can: ["create", "write"],
      published: "yes",
      whose: "own",
    });
    await post("/admin/roles/save", {
      id,
      name: "Book editor",
      also: ["write-images", "delete-own-images", "comments"],
    });
    expect(named("Book editor")?.permissions).toEqual([
      {
        can: ["create", "write"],
        tables: ["posts", "pages"],
        fields: ["all", "published"],
        whose: "own",
        if: true,
      },
      {
        can: ["see", "create", "write"],
        tables: ["images"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      { can: ["delete"], tables: ["images"], whose: "own", if: true },
      { can: ["write"], tables: ["comments"], fields: ["all"], whose: "any", if: true },
    ]);
    const shown = (await get(at)).text;
    expect(shown).toContain("Create, write and publish posts and pages they made.");
    expect(shown).toMatch(/value="comments" checked/);
    // Adding images includes seeing them.
    expect(shown).toMatch(/value="see-images" checked/);
    expect(shown).not.toMatch(/value="delete-images" checked/);
    expect(shown).not.toMatch(/value="themes" checked/);
    expect((await get("/admin/roles")).text).toContain("Look after comments");
    expect((await get("/admin/staff/invite")).text).toContain(`value="${id}"`);
  });

  it("lets a role do something that isn't content, within limits", async () => {
    await post("/admin/roles/save", { name: "Backup helper", description: "" });
    const id = named("Backup helper")?.id ?? "";
    const form = (await get(`/admin/roles/abilities?role=${id}`)).text;
    expect(form).toContain("back up the site");
    // Restoring stays with the owner and managers, so it isn't offered.
    expect(form).not.toContain("restore a backup");
    await post("/admin/roles/abilities", {
      role: id,
      ability: "backups.make",
      most: "cap",
      count: "2",
      per: "day",
      each: "person",
      confirm: "passkey",
      tell: "owner",
    });
    expect(named("Backup helper")?.permissions).toEqual([
      {
        can: ["do"],
        abilities: ["backups.make"],
        limits: {
          most: [{ count: 2, per: "day", each: "person" }],
          confirm: "passkey",
          tell: ["owner"],
        },
      },
    ]);
    const page = (await get(`/admin/roles?edit=${id}`)).text;
    expect(page).toContain(
      "Back up the site, at most 2 a day for each person, once they&#39;ve confirmed it&#39;s them with a passkey. It tells the owner.",
    );
    const was = page.match(/abilities\/remove\?role=[^&]+&amp;n=0&amp;was=([0-9a-f]+)/)?.[1] ?? "";
    await post(`/admin/roles/abilities/remove?role=${id}&n=0&was=${was}`, {});
    expect(named("Backup helper")?.permissions).toEqual([]);
  });

  it("shows what the site fixes for everyone, and what its own jobs can do", async () => {
    const roles = (await get("/admin/roles")).text;
    expect(roles).toContain("The same for everyone");
    expect(roles).toContain("Adding or removing a passkey always asks for one");
    expect(roles).toContain("The site's own jobs");
    expect(roles).toContain("Signing in checks a passkey");
  });

  it("starts from another role, and never from or with what only the owner opens", async () => {
    await post("/admin/roles/save", { name: "Second writer", from: "writer" });
    expect(named("Second writer")?.permissions).toEqual(named("Writer")?.permissions);
    expect((await get("/admin/roles?new")).text).not.toContain('value="manager"');
    const id = named("Second writer")?.id ?? "";
    for (const table of ["people", "all", "activity", "html"]) {
      const bad = await permit(id, { table, can: "see" });
      expect(await bad.text()).toContain("Only the Owner and Manager");
    }
    expect(named("Second writer")?.permissions).toEqual(named("Writer")?.permissions);
  });

  it("changes and removes one permission, unless the role changed meanwhile", async () => {
    await post("/admin/roles/save", { name: "Sorter" });
    const id = named("Sorter")?.id ?? "";
    await permit(id, { table: "posts", can: "see" });
    await permit(id, { table: "pages", can: "see" });
    const links = [
      ...(await get(`/admin/roles?edit=${id}`)).text.matchAll(
        /roles\/permission\?[^"]*n=(\d)&amp;was=(\w+)/g,
      ),
    ];
    const [n = "", was = ""] = links[0]?.slice(1) ?? [];
    await permit(id, {
      n,
      was,
      table: "posts",
      can: ["create", "write"],
      every: "some",
      field: ["tags"],
    });
    expect(named("Sorter")?.permissions).toEqual([
      { can: ["create", "write"], tables: ["posts"], fields: ["tags"], whose: "any", if: true },
      { can: ["see"], tables: ["pages"], fields: ["all"], whose: "any", if: true },
    ]);
    const stale = await permit(id, { n, was, table: "posts", can: "delete" });
    expect(await stale.text()).toContain("changed on another page");
    const second = links.find((l) => l[1] === "1")?.[2] ?? "";
    await post(`/admin/roles/permission/remove?role=${id}&n=1&was=${second}`, {});
    expect(named("Sorter")?.permissions).toHaveLength(1);
    expect((await permit(id, { table: "posts", can: [] })).status).toBeGreaterThanOrEqual(400);
  });

  it("opens what a team made, and shows it the same way when it's changed", async () => {
    broker.teams.create(ownerPrincipal, { name: "News", kind: "team", roles: [], members: [] });
    broker.teams.create(ownerPrincipal, { name: "South", kind: "region", roles: [], members: [] });
    await post("/admin/roles/save", { name: "Team lead" });
    const id = named("Team lead")?.id ?? "";
    const fields = {
      table: "posts",
      can: ["write"],
      published: "yes",
      live: "no",
      in_team: "News",
    };
    const wrong = await permit(id, { ...fields, whose: "teams" });
    const saved = {
      can: ["write"],
      tables: ["posts"],
      fields: ["all", "published"],
      whose: { team: "News" },
      if: { published: false },
    };
    // Publishing changes whether it's live, so it can't depend on that.
    expect(named("Team lead")?.permissions).toEqual([]);
    expect(wrong.status).toBe(422);
    const again = await wrong.text();
    expect(again).toContain("isn't saved yet");
    expect(again).toMatch(/<option value="News" selected/);
    await permit(id, { ...fields, published: "", whose: "teams" });
    expect(named("Team lead")?.permissions).toEqual([{ ...saved, fields: ["all"] }]);
    const role = (await get(`/admin/roles?edit=${id}`)).text;
    expect(role).toContain("Write posts made by someone in News, only when it isn&#39;t live.");
    const edit = /href="(\/admin\/roles\/permission\?[^"]*n=0[^"]*)"/.exec(role)?.[1] ?? "";
    const form = (await get(edit.replaceAll("&amp;", "&"))).text;
    expect(form).toMatch(/<option value="teams" selected/);
    expect(form).toMatch(/<option value="News" selected/);
    expect(form).toMatch(/<option value="South"\s*>/);
    expect(form).toMatch(/<option value="no" selected/);
    // Anyone's, the ticked team no longer counts.
    const [n = "", was = ""] = /n=(\d)&amp;was=(\w+)/.exec(edit)?.slice(1) ?? [];
    await permit(id, { ...fields, published: "", n, was });
    expect(named("Team lead")?.permissions[0]).toMatchObject({ whose: "any" });
  });

  it("shows a condition on what an item links to, and keeps it when the form is saved", async () => {
    const { id } = broker.roles.create(ownerPrincipal, {
      name: "Section editor",
      permissions: [
        {
          can: ["write"],
          tables: ["pages"],
          fields: ["all"],
          whose: "any",
          if: { "parent.slug": "about" },
        },
      ],
    });
    const role = (await get(`/admin/roles?edit=${id}`)).text;
    expect(role).toMatch(/only when its parent&#39;s .*Slug.* is about/i);
    const edit = /href="(\/admin\/roles\/permission\?[^"]*n=0[^"]*)"/.exec(role)?.[1] ?? "";
    const [n = "", was = ""] = /n=(\d)&amp;was=(\w+)/.exec(edit)?.slice(1) ?? [];
    await permit(id, { table: "pages", can: ["write"], whose: "any", every: "all", n, was });
    expect(named("Section editor")?.permissions[0]).toMatchObject({
      if: { "parent.slug": "about" },
    });
  });

  it("lists Claude on the staff, with its roles", async () => {
    const staff = (await get("/admin/staff")).text;
    expect(staff).toContain('href="/admin/claude"');
    expect(staff).toContain("AI helper");
  });

  it("says what has to be so about whoever asks, and keeps it when the form is saved", async () => {
    const { id } = broker.roles.create(ownerPrincipal, {
      name: "Paid readers",
      permissions: [
        {
          can: ["see"],
          tables: ["pages"],
          fields: ["all"],
          whose: "any",
          if: true,
          asker: { plan: "paid" },
        },
      ],
    });
    const role = (await get(`/admin/roles?edit=${id}`)).text;
    expect(role).toMatch(/for someone whose Plan is Paid/);
    const edit = /href="(\/admin\/roles\/permission\?[^"]*n=0[^"]*)"/.exec(role)?.[1] ?? "";
    const [n = "", was = ""] = /n=(\d)&amp;was=(\w+)/.exec(edit)?.slice(1) ?? [];
    await permit(id, { table: "pages", can: ["see"], whose: "any", every: "all", n, was });
    expect(named("Paid readers")?.permissions[0]?.asker).toEqual({ plan: "paid" });
  });

  it("says a permission in words before it's saved", async () => {
    const said = async (fields: Record<string, string | string[]>) =>
      (
        await post("/admin/roles/permission/preview", {
          table: "posts",
          can: "write",
          whose: "any",
          ...fields,
        })
      ).text();
    expect(await said({ every: "some", field: ["tags"] })).toContain(
      "Write posts, only these fields: Tags.",
    );
    expect(await said({ can: "see", op_featured: "yes" })).toMatch(
      /See posts, only when .* is yes\./,
    );
    expect(await said({ whose: "shared" })).toContain("they made or that are shared with them");
    expect(await said({ published: "yes", live: "no" })).toContain(
      "Write and publish posts, only when it isn&#39;t live.",
    );
    // Half filled in, it shows a gap.
    expect(await said({ op_tags: "oneOf" })).toContain("Tags is one of …");
    expect(await said({ can: [] })).toContain("Choose what it opens.");
  });
});

describe("seeing what someone can do", () => {
  it("makes a key for an outside tool, shows it once, and ends it", async () => {
    expect((await get("/admin/keys")).text).toContain("No keys.");
    const form = (await get("/admin/keys/new")).text;
    for (const role of ["manager", "owner"])
      expect(form).not.toContain(`name="role" value="${role}"`);

    const preview = async (fields: Record<string, string>) =>
      (await post("/admin/keys/preview", { role: ["editor"], ...fields })).text();
    expect(await preview({})).not.toContain("publish");
    expect(await preview({ publish: "yes" })).toContain("Create, write and publish posts");

    const made = await post("/admin/keys", {
      name: "Sign-up form",
      role: ["writer"],
      days: "30",
    });
    expect(made.headers.get("cache-control")).toBe("no-store");
    const token = /value="(cfk_[\w-]+)"/.exec(await made.text())?.[1] as string;
    const key = broker.keys.who(token) as Principal;
    const list = (await get("/admin/keys")).text;
    expect(list).toContain("Sign-up form");
    expect(list).not.toContain(token);

    // Its work shows under its own name, not as Claude's.
    const doc = broker.createDraft(key, "posts", { title: "From a form", slug: "from-a-form" });
    const access = (await get(`/admin/access?who=person:${key.id}&item=${doc.id}`)).text;
    expect(access).toContain("Sign-up form (outside tool)");
    // What it may do comes from its roles, as for a person.
    expect(access).not.toContain("can never delete");
    expect((await get("/admin/activity")).text).toContain("Sign-up form");

    expect(
      (await post("/admin/keys", { name: "X", role: ["manager"], days: "30" })).status,
    ).not.toBe(200);
    await post(`/admin/keys/${key.id}/end`, {});
    expect(broker.keys.who(token)).toBeNull();
    expect((await get("/admin/keys")).text).toContain("No keys.");
  });

  it("adds a webhook, shows its secret once, and sends, pauses and removes it", async () => {
    const made = await post("/admin/webhooks", {
      name: "Team chat",
      url: "https://tool.example/in",
      events: "content.published",
    });
    expect(made.headers.get("cache-control")).toBe("no-store");
    const secret = /value="(whsec_[^"]+)"/.exec(await made.text())?.[1] as string;
    expect(secret).toBeTruthy();
    const hook = broker.webhooks.find(ownerPrincipal)[0];
    const at = `/admin/webhooks/${hook?.id}`;
    const shown = (await get(at)).text;
    expect(shown).toContain("Team chat");
    expect(shown).not.toContain(secret);

    await post(`${at}/test`, {});
    expect((await get(at)).text).toContain("Test message");
    await post(`${at}/pause`, { paused: "yes" });
    expect((await get("/admin/keys")).text).toContain("Paused");
    await post(`${at}/remove`, {});
    expect((await get("/admin/keys")).text).toContain("No webhooks.");
    expect((await post("/admin/webhooks", { name: "X", url: "http://a.example" })).status).toBe(
      422,
    );
    // What's too long or unknown is refused in plain words, never cut short or dropped.
    const wrong = await post("/admin/webhooks", {
      name: "x".repeat(61),
      url: "https://chat.example/in",
      events: ["content.published", "person.join"],
      extra: "1",
    });
    expect(wrong.status).toBe(422);
    const said = await wrong.text();
    expect(said).toContain("“Which tool is it for?” can have at most 60 letters.");
    expect(said).toContain("There&#39;s nothing called “extra” to fill in here.");
    expect(said).not.toMatch(/invalid|expected|received/i);
  });

  it("shows what the ticked roles add up to, only to people who manage people", async () => {
    const all = await (await post("/admin/staff/preview", { role: ["editor"] })).text();
    expect(all).toContain("Create, write, publish, delete and share posts, pages");
    expect(all).toContain("Everything else is closed.");
    expect(await (await post("/admin/staff/preview", { role: ["manager"] })).text()).toContain(
      "Everything.",
    );
    expect(await (await post("/admin/staff/preview", {})).text()).toContain("Nothing yet.");

    const { principal: kai, session } = broker.invites.accept(
      broker.invites.create(ownerPrincipal, { name: "Kai <b>", roles: ["writer"] }),
    );
    const page = await get(`/admin/staff/${kai.id}`);
    expect(page.text).toContain("Kai &lt;b&gt;");
    expect(page.text).toContain("Create and write posts they made or that are shared with them.");
    expect(page.text).toContain(`/admin/staff/${kai.id}/access`);
    // Nobody changes the owner from here, the owner included.
    expect((await get(`/admin/staff/${ownerPrincipal.id}`)).text).not.toContain("/pause");
    expect((await get("/admin/staff/user:nobody")).status).toBe(404);
    const res = await app.request(`/admin/staff/${kai.id}`, {
      headers: { cookie: `cf_session=${session}` },
    });
    expect(res.status).toBe(403);
  });
});

describe("admin stylesheet", () => {
  it("has its version in the address and is never kept without checking", async () => {
    const href = /href="(\/admin\/admin\.css\?v=[a-f0-9]{10})"/.exec(
      (await get("/admin")).text,
    )?.[1];
    const css = await app.request(href ?? "");
    expect(css.status).toBe(200);
    expect(css.headers.get("cache-control")).toBe("no-cache");
  });
});

describe("autosave on an imported post", () => {
  it("changing it and changing it back shows it as live again, keeping the date's seconds", async () => {
    const at = "2020-03-04T05:06:07.000Z";
    const d = broker.createDraft(ownerPrincipal, "posts", {
      title: "Old",
      slug: "old-post",
      publishedAt: at,
    });
    const live = broker.publish(ownerPrincipal, d.id);
    expect((await get(`/admin/edit/${d.id}`)).text).toContain(
      `name="publishedAt__was" value="${at}"`,
    );
    const save = async (title: string, version: string) =>
      (await (
        await post("/admin/autosave/posts", {
          _id: d.id,
          _version: version,
          title,
          slug: "old-post",
          publishedAt: at.slice(0, 16),
          publishedAt__was: at,
        })
      ).json()) as { versionId: string; status: string };
    const changed = await save("Older", live.versionId);
    expect(changed.status).toBe("published_with_changes");
    expect(broker.get(ownerPrincipal, d.id, { drafts: true }).data.publishedAt).toBe(at);
    expect(await save("Old", changed.versionId)).toMatchObject({
      status: "published",
      versionId: live.versionId,
    });
  });
});

describe("privacy page", () => {
  it("shows what is kept with the site's own lifetimes filled in", async () => {
    const { text } = await get("/admin/privacy");
    expect(text).toContain(`Kept: ${broker.keepActivityDays} days`);
    expect(text).not.toContain("Days}");
  });

  it("starts a privacy notice as a draft, never published", async () => {
    const res = await post("/admin/privacy/notice", {});
    expect(res.status).toBe(303);
    const id = res.headers.get("location")?.split("/").pop() ?? "";
    const draft = broker.get(ownerPrincipal, id, { drafts: true });
    expect(draft.status).toBe("draft");
    const body = JSON.stringify(draft.data.body);
    expect(body).toContain(`kept for ${broker.keepActivityDays} days`);
    expect(body).toContain("[an email address people can write to about privacy]");
  });
});

describe("sharing", () => {
  it("opens shared items, offering only what they can do", async () => {
    const doc = broker.createDraft(ownerPrincipal, "posts", { title: "Joint", slug: "joint" });
    const author = broker.roles.create(ownerPrincipal, {
      name: "Author",
      permissions: [
        {
          can: ["create", "write", "delete"],
          tables: ["posts"],
          fields: ["all", "published"],
          whose: "own",
          if: true,
        },
      ],
    }).id;
    const publisher = broker.roles.create(ownerPrincipal, {
      name: "Publisher",
      permissions: [
        {
          can: ["create", "write"],
          tables: ["posts"],
          fields: ["all", "published"],
          whose: "shared",
          if: true,
        },
      ],
    }).id;
    for (const role of [publisher, "writer"]) {
      const invite = broker.invites.create(ownerPrincipal, { name: role, roles: [author, role] });
      const who = broker.invites.accept(invite, { name: role });
      const see = async (path: string) => {
        const res = await app.request(path, { headers: { cookie: `cf_session=${who.session}` } });
        return { status: res.status, text: await res.text() };
      };
      expect((await see("/admin/content/posts")).text).not.toContain("Joint");
      expect((await see(`/admin/edit/${doc.id}`)).status).toBe(403);
      broker.sharing.set(ownerPrincipal, doc.id, [who.principal.id]);
      expect((await see("/admin/content/posts")).text).toContain("Joint");
      const page = await see(`/admin/edit/${doc.id}`);
      expect(page.status).toBe(200);
      expect(page.text.includes("Publish now"), role).toBe(role === publisher);
      expect(page.text, role).not.toContain("/admin/trash/");
    }
  });

  it("lets a role open shared items, and the owner share one from its page", async () => {
    const role = broker.roles.create(ownerPrincipal, {
      name: "Helper",
      permissions: [
        { can: ["create", "write"], tables: ["posts"], fields: ["all"], whose: "shared", if: true },
      ],
    }).id;

    const invite = broker.invites.create(ownerPrincipal, { name: "Finn", roles: [role] });
    const finn = broker.invites.accept(invite, { name: "Finn" });
    const asFinn = async (path: string) => {
      const res = await app.request(path, { headers: { cookie: `cf_session=${finn.session}` } });
      return { status: res.status, text: await res.text() };
    };
    const doc = broker.createDraft(ownerPrincipal, "posts", {
      title: "Together",
      slug: "together",
    });
    expect((await asFinn("/admin/content/posts")).text).not.toContain("Together");
    expect((await asFinn("/admin/new/posts")).status).toBe(200);

    expect((await get(`/admin/edit/${doc.id}`)).text).toContain("Finn (can see, edit)");
    // The field is on every content type, before the first save too.
    for (const type of ["pages", "categories", "tags", "menus"])
      expect((await get(`/admin/new/${type}`)).text, type).toContain("Shared with");
    const save = (fields: Record<string, string | string[]>) =>
      post("/admin/save/posts", {
        _id: doc.id,
        _version: broker.get(ownerPrincipal, doc.id, { drafts: true }).versionId,
        title: "Together",
        slug: "together",
        ...fields,
      });
    const id = finn.principal.id;
    await save({ _share: id, _share_was: "" });
    expect((await asFinn("/admin/content/posts")).text).toContain("Together");
    const page = await asFinn(`/admin/edit/${doc.id}`);
    expect(page.status).toBe(200);
    expect(page.text).not.toContain("Shared with");

    // Saving without touching the field changes nothing; a page opened earlier can't undo a removal.
    await save({});
    expect(broker.sharing.find(ownerPrincipal, { id: doc.id })?.[0]?.shared).toBe(true);
    await save({ _share: [], _share_was: id });
    expect(broker.sharing.find(ownerPrincipal, { id: doc.id })?.[0]?.shared).toBe(false);
    await save({ _share: id, _share_was: id });
    expect(broker.sharing.find(ownerPrincipal, { id: doc.id })?.[0]?.shared).toBe(false);

    // A new item can be shared as it's made, and content versions never hold who it's shared with.
    await post("/admin/save/pages", { title: "Fresh", slug: "fresh", _share: id, _share_was: "" });
    const fresh = broker.bySlug(ownerPrincipal, "pages", "fresh");
    expect(fresh).toBeNull();
    const page2 = broker.find(ownerPrincipal, "pages", { search: "Fresh", drafts: true })[0];
    expect(JSON.stringify(page2?.data)).not.toContain(id);
  });
});

describe("a person's data", () => {
  it("downloads it, and erases someone who was removed with a choice about their work", async () => {
    const token = broker.invites.create(ownerPrincipal, { name: "Wren", roles: ["editor"] });
    const wren = broker.invites.accept(token, { name: "Wren" }).principal;
    const draft = broker.createDraft(wren, "posts", { title: "Wren's post", slug: "wrens-post" });
    broker.publish(wren, draft.id);
    const file = await post(`/admin/staff/${wren.id}/data`, {});
    expect(file.headers.get("content-disposition")).toContain("attachment");
    expect(JSON.parse(await file.text()).account.name).toBe("Wren");

    await post(`/admin/staff/${wren.id}/remove`, {});
    const ask = await get(`/admin/staff/${wren.id}/erase`);
    expect(ask.text).toContain("What happens to their work?");
    expect(ask.text).toContain(draft.id);
    // Without the confirmation, nothing happens.
    await post(`/admin/staff/${wren.id}/erase`, { choice: "asked", delete: draft.id });
    expect(broker.get(ownerPrincipal, draft.id).data.title).toBe("Wren's post");
    await post(`/admin/staff/${wren.id}/erase`, {
      choice: "asked",
      delete: draft.id,
      confirm: "yes",
    });
    expect(() => broker.get(ownerPrincipal, draft.id)).toThrow();
    expect((await get("/admin/staff")).text).not.toContain("Wren");
  });
});

describe("theme suggestions", () => {
  it("lists what the theme works best with, marking what the site already has", async () => {
    const shown = new Hono();
    mountAdmin(shown, {
      broker,
      secret: "s",
      agentId: agent.id,
      site: {
        render: async () => ({ status: 200, html: "<h1>Home</h1>" }),
        css: () => "",
        recommends: () => ({
          types: [
            { id: "posts", label: "Posts", why: "" },
            { id: "book", label: "Books", why: "A shelf on the home page" },
          ],
          pages: [{ id: "shelf", label: "My shelf", why: "Every book on one page" }],
          plugins: [{ id: "reading-time", label: "Reading time", why: "" }],
        }),
      },
    });
    const link = new URL(createLoginLink("s", "http://localhost"));
    const signin = await shown.request(link.pathname + link.search);
    const jar = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const text = await (await shown.request("/admin/theme", { headers: { cookie: jar } })).text();
    expect(text).toContain("This theme works best with");
    expect(text).toContain("A shelf on the home page");
    expect(text).toMatch(/Ready<\/span>\s*<div class="grow"><strong>Posts/);
    expect(text).toContain("Ask Claude to add a “Books” content type");
    expect(text).toContain("Not installed");
    expect(broker.types.book).toBeUndefined();
    expect(text).toContain("A page at /shelf");
    const token = /name="_csrf" value="([^"]+)"/.exec(text)?.[1] ?? "";
    const send = (slug: string) =>
      shown.request(`/admin/theme/pages/${slug}`, {
        method: "POST",
        body: new URLSearchParams({ _csrf: token }),
        headers: {
          cookie: jar,
          origin: "http://localhost",
          host: "localhost",
          "content-type": "application/x-www-form-urlencoded",
        },
      });
    expect((await send("shelf")).headers.get("location")).toBe(
      "/admin/theme?done=page-made&page=shelf",
    );
    // Once is enough, and only what the theme asked for.
    await send("shelf");
    await send("other");
    const pages = broker.find(ownerPrincipal, "pages", { drafts: true });
    expect(pages.filter((x) => /^(shelf|other)/.test(String(x.slug)))).toMatchObject([
      { slug: "shelf", status: "published", data: { title: "My shelf" } },
    ]);
  });
});

describe("check access", () => {
  it("shows what a person or role can do with an item, and why", async () => {
    const token = broker.invites.create(ownerPrincipal, { name: "Robin", roles: ["writer"] });
    const { principal: robin, session } = broker.invites.accept(token, { name: "Robin" });
    const doc = broker.createDraft(ownerPrincipal, "posts", {
      title: "Winter <soup>",
      slug: "winter-soup",
    });
    const start = await get("/admin/access?q=winter");
    expect(start.text).toContain("Winter &lt;soup&gt;");
    expect(start.text).toContain(`item=${doc.id}`);

    const url = (who: string) => `/admin/access?who=${encodeURIComponent(who)}&item=${doc.id}`;
    const no = await get(url(`person:${robin.id}`));
    expect(no.text).toContain("Robin and “Winter &lt;soup&gt;”");
    expect(no.text).toMatch(/>No<\/span><strong>Edit<\/strong>/);
    expect(no.text).toContain(
      "Only this is open: Create and write posts they made or that are shared with them.",
    );
    expect(no.text).toContain("live yet, so only people who can see drafts");
    broker.sharing.set(ownerPrincipal, doc.id, [robin.id]);
    const yes = await get(url(`person:${robin.id}`));
    expect(yes.text).toMatch(/>Yes<\/span><strong>Edit<\/strong>/);
    expect((await get(url("role:reviewer"))).text).toContain("Someone with the role Reviewer");
    expect((await get(`/admin/edit/${doc.id}`)).text).toContain(`/admin/access?item=${doc.id}`);

    // Only for people who manage people.
    const res = await app.request(url("role:reviewer"), {
      headers: { cookie: `cf_session=${session}` },
    });
    expect(res.status).toBe(403);
  });
});

describe("a new kind of content", () => {
  it("is closed until a role opens it, as for another kind if that's quicker", async () => {
    broker.types.recipe = {
      titleField: "title",
      fields: { title: { kind: "text", required: true } },
    };
    const token = broker.invites.create(ownerPrincipal, { name: "Ash", roles: ["editor"] });
    const { session } = broker.invites.accept(token, { name: "Ash" });
    const asAsh = async (path: string) => {
      const res = await app.request(path, { headers: { cookie: `cf_session=${session}` } });
      return { status: res.status, text: await res.text() };
    };
    expect((await asAsh("/admin/area/content")).text).not.toContain("/admin/content/recipe");
    expect((await asAsh("/admin/roles/type/recipe")).status).toBe(403);
    const roles = (await get("/admin/roles")).text;
    expect(roles).toContain("Closed for now");
    expect(roles).toContain("/admin/roles/type/recipe");

    const ask = (await get("/admin/roles/type/recipe")).text;
    expect(ask).toContain("Who works with recipes?");
    expect(ask).toMatch(/<option value="posts" selected/);
    await post("/admin/roles/type/recipe", { like: "posts" });
    expect((await get("/admin/roles")).text).not.toContain("Closed for now");
    expect((await asAsh("/admin/area/content")).text).toContain("/admin/content/recipe");
    delete broker.types.recipe;
  });
});

describe("a role that opens some fields", () => {
  it("is made a field at a time, and the edit page shows only what it opens", async () => {
    const role = broker.roles.create(ownerPrincipal, { name: "Organizer", permissions: [] }).id;
    const tag = broker.createDraft(ownerPrincipal, "tags", { name: "Harbor", slug: "harbor-some" });
    broker.publish(ownerPrincipal, tag.id);
    const some = `/admin/roles/permission?role=${encodeURIComponent(role)}`;
    expect((await get(`${some}&type=posts`)).text).toMatch(/name="every" value="all" checked/);
    const when = {
      op_publishedAt: "between",
      v_publishedAt: "2026-01-01T00:00",
      to_publishedAt: "2026-12-31T00:00",
    };
    const shared = { role, table: "posts", whose: "any", every: "some", ...when };
    for (const fields of [
      { can: "see", field: ["title", "slug", "excerpt"] },
      { can: ["create", "write"], field: ["tags"] },
    ]) {
      const made = await post("/admin/roles/permission", { ...shared, ...fields });
      expect(made.status, await made.clone().text()).toBe(302);
    }
    const where = {
      publishedAt: { $gte: "2026-01-01T00:00:00.000Z", $lte: "2026-12-31T00:00:00.000Z" },
    };
    expect(broker.roles.find(ownerPrincipal).find((r) => r.id === role)?.permissions).toEqual([
      {
        can: ["see"],
        tables: ["posts"],
        fields: ["title", "slug", "excerpt"],
        whose: "any",
        if: where,
      },
      { can: ["create", "write"], tables: ["posts"], fields: ["tags"], whose: "any", if: where },
    ]);
    const page = (await get(`/admin/roles?edit=${encodeURIComponent(role)}`)).text;
    expect(page).toContain("only these fields: Title, Slug and Excerpt.");
    const editLine = /href="(\/admin\/roles\/permission\?[^"]*n=0[^"]*)"/.exec(page)?.[1] ?? "";
    expect((await get(editLine.replaceAll("&amp;", "&"))).text).toContain(
      'value="2026-12-31T00:00"',
    );

    const doc = broker.createDraft(ownerPrincipal, "posts", {
      title: "Some fields",
      slug: "some-fields",
      excerpt: "Readable",
      featured: true,
      publishedAt: "2026-06-01T00:00:00.000Z",
      body: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Private words" }] }],
      },
    });
    const token = broker.invites.create(ownerPrincipal, { name: "Lee", roles: [role] });
    const invite = await app.request(`/admin/invite/${token}`);
    expect(invite.status).toBe(200);
    expect(await invite.text()).toContain("<dt>Organizer</dt>");
    const { session } = broker.invites.accept(token, { name: "Lee" });
    const headers = { cookie: `cf_session=${session}` };
    const asLee = async (path: string) => {
      const res = await app.request(path, { headers });
      return { status: res.status, text: await res.text() };
    };
    const edit = (await asLee(`/admin/edit/${doc.id}`)).text;
    expect(edit).toContain("Readable");
    expect(edit).not.toContain("Private words");
    expect(edit).not.toContain('name="title"');
    expect(edit).not.toContain('name="body"');
    expect(edit).not.toContain("/_preview/");
    expect(edit).toContain('name="tags"');
    expect((await asLee(`/admin/preview/${doc.id}`)).status).toBe(403);
    expect((await asLee("/admin/content/posts")).text).not.toContain("/admin/new/posts");

    const form = new URLSearchParams({
      _csrf: /name="_csrf" value="([^"]+)"/.exec(edit)?.[1] ?? "",
      _id: doc.id,
      _version: String(doc.versionId),
      tags: tag.id,
      title: "Sneaky",
    });
    const saved = await app.request("/admin/save/posts", {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
      body: form,
    });
    expect(saved.status).toBe(302);
    // Fields that weren't on the page are kept, not emptied.
    expect(broker.get(ownerPrincipal, doc.id, { drafts: true }).data).toMatchObject({
      title: "Some fields",
      featured: true,
      excerpt: "Readable",
      tags: [tag.id],
    });

    const check = (await get(`/admin/access?who=role:${role}&item=${doc.id}`)).text;
    expect(check).toMatch(/Edit<\/span><strong>Tags/);
    expect(check).toMatch(/Hidden<\/span><strong>Body/);
  });
});

describe("the trash page", () => {
  it("lists what was deleted, brings it back, and asks before deleting forever", async () => {
    await signIn();
    const make = (title: string, slug: string) =>
      broker.createDraft(ownerPrincipal, "posts", { title, slug });
    const [a, b] = [make("First <b>", "first"), make("Second", "second")];
    expect((await get("/admin/trash")).text).toContain("The trash is empty");
    const moved = await post("/admin/bulk/posts", {
      action: "trash",
      confirm: "yes",
      ids: [a.id, b.id],
    });
    expect(moved.headers.get("location")).toContain("done=trashed");
    const list = (await get("/admin/trash")).text;
    expect(list).toContain("First &lt;b&gt;");
    expect(list).toContain("30 days left");
    expect((await get("/admin/content/posts")).text).toContain('href="/admin/trash"');

    const back = await post("/admin/trash", { restore: a.id });
    expect(back.headers.get("location")).toBe(`/admin/edit/${a.id}?done=untrashed`);
    expect(broker.get(ownerPrincipal, a.id, { drafts: true }).status).toBe("draft");

    // Its address was taken meanwhile, and the page says so.
    make("New second", "second");
    const asked = await (await post("/admin/trash", { forever: "selected", ids: [b.id] })).text();
    expect(asked).toContain("Delete this forever?");
    expect(broker.trash.find(ownerPrincipal)).toHaveLength(1);
    const renamed = await (await post("/admin/trash", { restore: b.id })).text();
    expect(renamed).toContain("second-2");

    broker.trash.put(ownerPrincipal, b.id);
    await post("/admin/trash", { forever: "selected", confirm: "yes", ids: [b.id, a.id] });
    expect(broker.trash.find(ownerPrincipal)).toHaveLength(0);
    // Only what's in the trash goes, whatever the form asks for.
    expect(broker.get(ownerPrincipal, a.id, { drafts: true }).id).toBe(a.id);
  });
});

describe("fields of your own", () => {
  it("adds one, shows it in the editor, and removes it again", async () => {
    const add = (fields: Record<string, string>) =>
      post("/admin/types/field?type=posts", { label: "", help: "", ...fields });
    const none = await add({ label: "Level", kind: "choice" });
    expect(none.status).toBe(422);
    const again = await none.text();
    expect(again).toContain("at least one thing to choose from");
    expect(again).toContain('value="Level"');

    const made = await add({ label: "Level", kind: "choice", choices: "Easy\nQuite hard\n" });
    expect(made.headers.get("location")).toBe("/admin/types?done=posts%2Flevel");
    expect((await get("/admin/types?done=posts%2Flevel")).text).toContain("“Level” is saved");
    const writing = (await get("/admin/new/posts")).text;
    expect(writing).toContain("Your fields");
    expect(writing).toContain('<option value="quite-hard" >Quite hard</option>');

    await post("/admin/types/field?type=posts&name=level", {
      label: "Difficulty",
      "choice:easy": "Easy",
      "choice:quite-hard": "Hard",
      choices: "Very hard",
    });
    expect(broker.types.posts?.fields.level).toMatchObject({
      label: "Difficulty",
      choices: { easy: "Easy", "quite-hard": "Hard", "very-hard": "Very hard" },
    });
    await post("/admin/types/remove?type=posts&name=level", {});
    expect((await get("/admin/new/posts")).text).not.toContain("Difficulty");
    await post("/admin/types/back?type=posts&name=level", {});
    expect((await get("/admin/new/posts")).text).toContain("Difficulty");
  });

  it("takes money as people write it, and keeps it in cents", async () => {
    const wrong = await post("/admin/types/field?type=posts", {
      label: "Price",
      kind: "money",
      currency: "XX",
    });
    expect(wrong.status).toBe(422);
    await post("/admin/types/field?type=posts", { label: "Price", kind: "money", currency: "eur" });
    expect(broker.types.posts?.fields.price).toMatchObject({ kind: "number", currency: "EUR" });
    expect((await get("/admin/types")).text).toContain("Money: EUR");
    await post("/admin/save/posts", {
      _id: "",
      _version: "",
      title: "For sale",
      slug: "for-sale",
      price: "€1,012.5",
      _then: "publish",
    });
    const saved = broker.bySlug(ownerPrincipal, "posts", "for-sale");
    expect(saved?.data.price).toBe(101250);
    const form = (await get(`/admin/edit/${saved?.id}`)).text;
    expect(form).toContain('value="1012.50"');
    expect(form).toContain('inputmode="decimal"');
  });

  it("shows a second formatted text once, next to the text", async () => {
    await post("/admin/types/field?type=posts", { label: "In short", kind: "rich" });
    const { text } = await get("/admin/new/posts");
    expect(text.match(/name="in_short"/g)).toHaveLength(1);
    expect(text.match(/id="focus"/g)).toHaveLength(1);
  });
});

describe("content types of your own", () => {
  it("has no publishing or history for what's never published", async () => {
    // Never published: what people send, read only by whoever works here.
    await startSite({
      notes: { titleField: "subject", fields: { subject: f.text(), body: f.richText() } },
    });
    const { id } = broker.createDraft(ownerPrincipal, "notes", { subject: "Hello" });
    const { status, text } = await get(`/admin/edit/${id}`);
    expect(status).toBe(200);
    expect(text).toContain('name="subject"');
    expect(text).not.toContain("History (");
    expect(text).not.toContain("Publish now");
    expect(text).not.toContain("Publish later");
    const saved = await post("/admin/save/notes", { _id: id, _version: "", subject: "Hi there" });
    expect(saved.status).toBe(302);
    expect(broker.get(ownerPrincipal, id, { drafts: true }).data.subject).toBe("Hi there");
  });

  it("has one plain form for a type without a text", async () => {
    const type = broker.kinds.create(ownerPrincipal, "Question");
    expect((await get(`/admin/new/${type}`)).text).toContain('class="writer-tabs"');
    expect((await get("/admin/types")).text).toContain(
      `/admin/types/remove?type=${type}&amp;name=body`,
    );
    await post(`/admin/types/remove?type=${type}&name=body`, {});
    const { text } = await get(`/admin/new/${type}`);
    expect(text).not.toContain('class="writer-tabs"');
    expect(text).not.toContain('name="body"');
    for (const name of ["title", "slug", "excerpt"]) expect(text).toContain(`name="${name}"`);
    expect((await get(`/admin/types?done=${type}%2Fbody`)).text).toContain("“Text” is removed");
    await post(`/admin/types/back?type=${type}&name=body`, {});
    expect((await get(`/admin/new/${type}`)).text).toContain('name="body"');
  });

  it("makes the choices of a field a list of its own", async () => {
    const field = { label: "Flavor", kind: "choice", choices: "Sweet\nSour" };
    await post("/admin/types/field?type=posts", { ...field, help: "", many: "1" });
    const form = (await get("/admin/types/field?type=posts&name=flavor")).text;
    expect(form).toContain("Its 2 choices become items");
    const refused = await post("/admin/types/link?type=posts&name=flavor", { one: "Page" });
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain("already one called “Page”");
    const made = await post("/admin/types/link?type=posts&name=flavor", { one: "Flavor" });
    expect(made.headers.get("location")).toBe("/admin/types?linked=posts%2Fflavor");
    const { text } = await get("/admin/types?linked=posts%2Fflavor");
    expect(text).toContain("“Flavor” is a list of its own now");
    expect(text).toContain('href="/admin/content/flavors"');
    expect((await get("/admin/content/flavors")).text).toContain("Sour");
    // It has no choices any more, so there's nothing left to turn into a list.
    expect((await get("/admin/types/field?type=posts&name=flavor")).text).not.toContain(
      "Make it a list",
    );
    broker.fields.remove(ownerPrincipal, "posts", "flavor");
  });

  it("asks whether visitors see a new kind, and keeps it from them when told no", async () => {
    await post("/admin/types/new", { name: "Lesson", visitors: "no" });
    expect(broker.roles.visitors(ownerPrincipal)).toMatchObject({ everything: false });
    expect(broker.roles.visitors(ownerPrincipal).types).not.toContain("lessons");
    expect(broker.roles.visitors(ownerPrincipal).types).toContain("posts");
    const page = (await get("/admin/roles/visitors")).text;
    expect(page).toContain('value="lessons" ');
    await post("/admin/roles/visitors", { seen: "everything" });
    expect(broker.roles.visitors(ownerPrincipal).everything).toBe(true);
    expect((await get("/admin/roles")).text).toContain("Everything published");
    await post("/admin/types/remove-type?type=lessons", {});
  });

  it("makes one, lists it under Content, and removes it while it's empty", async () => {
    const refused = await post("/admin/types/new", { name: "Post" });
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain("already one called “Post”");
    const made = await post("/admin/types/new", { name: "Field trip" });
    expect(made.headers.get("location")).toBe("/admin/types?made=field_trips");
    const { text } = await get("/admin/types?made=field_trips");
    expect(text).toContain("Field trips are ready");
    expect(text).toContain("/field-trips/…");
    expect(text).toContain('href="/admin/content/field_trips"');
    await post("/admin/types/field?type=field_trips", { label: "Distance", kind: "number" });
    expect((await get("/admin/new/field_trips")).text).toContain('name="distance"');
    expect((await get("/admin/roles")).text).toContain('href="/admin/roles/type/field_trips"');
    expect((await get("/admin/types/change?type=field_trips")).text).toContain("nothing in it");
    await post("/admin/types/remove-type?type=field_trips", {});
    expect((await get("/admin/types")).text).not.toContain("Field trip");
  });

  it("takes a word of its own for several", async () => {
    const made = await post("/admin/types/new", { name: "Child", several: "Children" });
    expect(made.headers.get("location")).toBe("/admin/types?made=children");
    expect(broker.kinds.called("children")).toEqual({ one: "Child", many: "Children" });
    expect(broker.types.children?.route).toBe("/children/:slug");
    broker.kinds.remove(ownerPrincipal, "children");
  });

  it("calls categories something else everywhere, with fields of their own", async () => {
    const named = { one: "Book", many: "Books" };
    const taken = await post("/admin/types/call?type=categories", { one: "Post", many: "Posts" });
    expect(taken.status).toBe(422);
    expect(await taken.text()).toContain('value="Posts"');
    const said = await post("/admin/types/call?type=categories", named);
    expect(said.headers.get("location")).toBe("/admin/types?called=categories");
    expect((await get("/admin/types?called=categories")).text).toContain("re called books now");
    await post("/admin/types/field?type=categories", { label: "Subtitle", kind: "text" });
    const form = (await get("/admin/new/categories")).text;
    expect(form).toContain("New book");
    expect(form).toContain('name="subtitle"');
    const list = (await get("/admin/content/posts")).text;
    expect(list).toContain('href="/admin/content/categories"');
    expect(list).not.toMatch(/categories<|Categories|>Category/);
    expect((await get("/admin/new/posts")).text).toMatch(/Books/);
    await post("/admin/types/call?type=categories", { ...named, first: "1" });
    expect((await get("/admin/content/categories")).text).toContain("New category");
  });

  it("renames one, moves what's in it, and deletes the rest once someone is sure", async () => {
    broker.kinds.create(ownerPrincipal, "Tale");
    broker.fields.create(ownerPrincipal, "tales", { kind: "text", label: "Teller" });
    const data = { title: "A fox", slug: "a-fox", teller: "Ann" };
    const { id } = broker.createDraft(ownerPrincipal, "tales", data);
    const taken = await post("/admin/types/rename?type=tales", { name: "Post" });
    expect(taken.status).toBe(422);
    expect(await taken.text()).toContain('value="Post"');
    const renamed = await post("/admin/types/rename?type=tales", { name: "Fable" });
    expect(renamed.headers.get("location")).toBe("/admin/types?renamed=fables");
    expect((await get("/admin/types?renamed=fables")).text).toContain("/tales/…");
    const said = { name: "Fable", several: "Fabulae" };
    const own = await post("/admin/types/rename?type=fables", said);
    expect(own.headers.get("location")).toBe("/admin/types?renamed=fabulae");
    expect((await get("/admin/types/change?type=fabulae")).text).toContain('value="Fabulae"');
    await post("/admin/types/rename?type=fabulae", { name: "Fable" });

    broker.kinds.create(ownerPrincipal, "Legend");
    const { text } = await get("/admin/types/move-items?type=fables&to=legends");
    expect(text).toContain('<option value="into:title" selected>Title</option>');
    expect(text).toContain('<option value="new" selected>A new field like it</option>');
    const sent = { to_title: "into:title", to_teller: "", remove: "1" };
    const missing = await post("/admin/types/move-items?type=fables&to=legends", sent);
    expect(missing.status).toBe(422);
    expect(await missing.text()).toContain("choose where “Teller” goes");
    const moved = await post("/admin/types/move-items?type=fables&to=legends", {
      ...sent,
      to_teller: "new",
    });
    expect(moved.headers.get("location")).toBe("/admin/types?moved=1&to=legends");
    expect((await get("/admin/types?moved=1&to=legends")).text).toContain(
      "1 item moved to legends",
    );
    expect(broker.get(ownerPrincipal, id, { drafts: true })).toMatchObject({
      type: "legends",
      data,
    });
    expect(broker.types).not.toHaveProperty("fables");

    const unsure = await post("/admin/types/remove-type?type=legends", { sure: "yes" });
    expect(unsure.status).toBe(422);
    expect(await unsure.text()).toContain("Nothing was deleted");
    await post("/admin/types/remove-type?type=legends", { sure: "Legends" });
    expect(broker.types).not.toHaveProperty("legends");
    expect(() => broker.get(ownerPrincipal, id, { drafts: true })).toThrow();
  });
});
