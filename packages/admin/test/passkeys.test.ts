import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Broker, openDatabase } from "@contentflurry/core";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createLoginLink, mountAdmin, ownerPrincipal, sessionCookie } from "../src/index.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

let broker: Broker;
let app: Hono;
let session: string;
let time: number;

const cookieOf = (res: Response, name: string) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0] ?? "")
    .find((c) => c.startsWith(`${name}=`) && c.length > name.length + 1) ?? "";

async function signInWithLink() {
  const link = new URL(createLoginLink("s", "http://localhost"));
  const res = await app.request(link.pathname + link.search);
  session = res.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function csrf() {
  const res = await app.request("/admin/account", { headers: { cookie: session } });
  return /name="_csrf" value="([^"]+)"/.exec(await res.text())?.[1] ?? "";
}

async function send(
  path: string,
  fields: Record<string, string>,
  extra = "",
  origin = "http://localhost",
) {
  return app.request(path, {
    method: "POST",
    body: new URLSearchParams(fields),
    headers: {
      cookie: [session, extra].filter(Boolean).join("; "),
      "content-type": "application/x-www-form-urlencoded",
      origin,
      host: "localhost",
    },
  });
}

/** One whole ceremony: ask for options, let the authenticator answer, send it back. */
async function ceremony(
  kind: "register" | "signin" | "confirm" | "approve",
  answer: (o: { challenge: string }) => unknown,
  token = "",
  more: Record<string, string> = {},
) {
  const fields: Record<string, string> = token ? { _csrf: token, ...more } : more;
  const first = await send(`/admin/passkey/${kind}/options`, fields);
  const { options } = (await first.json()) as { options: { challenge: string } };
  const handle = cookieOf(first, "cf_passkey");
  return send(
    `/admin/passkey/${kind}`,
    { ...fields, name: "Test key", credential: JSON.stringify(answer(options)) },
    handle,
  );
}

beforeEach(() => {
  time = Date.now();
  broker = new Broker({
    clock: () => new Date(time),
    db: openDatabase(":memory:"),
    mediaDir: mkdtempSync(join(tmpdir(), "cf-passkey-media-")),
  });
  app = new Hono();
  mountAdmin(app, { broker, secret: "s", agentId: "agent:claude-desktop" });
});

describe("passkeys", () => {
  it("adds a passkey, then signs in with it after signing out", async () => {
    await signInWithLink();
    const auth = new SoftAuthenticator();
    const added = await ceremony("register", (o) => auth.create(o), await csrf());
    expect(added.status).toBe(200);
    expect(broker.passkeys.find(broker.principal(ownerPrincipal)).map((k) => k.name)).toEqual([
      "Test key",
    ]);

    await send("/admin/logout", { _csrf: await csrf() });
    session = "";
    const res = await ceremony("signin", (o) => auth.get(o));
    expect(res.status).toBe(200);
    session = cookieOf(res, "cf_session");
    const home = await app.request("/admin", { headers: { cookie: session } });
    expect(home.status).toBe(200);
    // Admin scripts may call this site and nothing else (D-047).
    const account = await app.request("/admin/account", { headers: { cookie: session } });
    expect(account.headers.get("content-security-policy")).toContain("connect-src 'self'");
    expect(home.headers.get("content-security-policy")).toMatch(
      /connect-src 'self'$|connect-src 'self';/,
    );
    expect(home.headers.get("content-security-policy")).not.toMatch(
      /(script|connect)-src[^;]*https?:/,
    );
  });

  it("approves one change Claude asked for, signed for that change only", async () => {
    await signInWithLink();
    const auth = new SoftAuthenticator();
    await ceremony("register", (o) => auth.create(o), await csrf());
    const owner = broker.principal(ownerPrincipal);
    const claude = () =>
      broker.principal({
        id: "agent:claude-desktop",
        kind: "agent",
        name: "Claude",
        for: { id: owner.id },
      });
    claude();
    await send("/admin/claude/asks", { _csrf: await csrf(), asks: "yes" });
    const hook = {
      name: "Chat",
      url: "https://chat.example/in",
      events: ["content.published" as const],
    };
    const one = broker.approvals.ask(claude(), "webhooks.create", hook);
    const two = broker.approvals.ask(claude(), "webhooks.create", { ...hook, name: "Other" });
    const page = await (
      await app.request("/admin/approvals", { headers: { cookie: session } })
    ).text();
    expect(page).toContain("Add a webhook called “Chat”.");

    // A signature asked for one change doesn't approve another.
    const first = await send("/admin/passkey/approve/options", {
      _csrf: await csrf(),
      about: one.fingerprint,
    });
    const { options } = (await first.json()) as { options: { challenge: string } };
    const swapped = await send(
      "/admin/passkey/approve",
      {
        _csrf: await csrf(),
        about: two.fingerprint,
        credential: JSON.stringify(auth.get(options)),
      },
      cookieOf(first, "cf_passkey"),
    );
    expect(swapped.status).toBe(401);
    expect(broker.webhooks.find(owner)).toEqual([]);

    const res = await ceremony("approve", (o) => auth.get(o), await csrf(), {
      about: one.fingerprint,
    });
    expect(res.status).toBe(200);
    expect(broker.webhooks.find(owner).map((w) => w.name)).toEqual(["Chat"]);
    expect(broker.approvals.find(owner).map((a) => a.fingerprint)).toEqual([two.fingerprint]);
  });

  it("refuses replays, other sites, unknown keys and cross-site requests", async () => {
    await signInWithLink();
    const auth = new SoftAuthenticator();
    await ceremony("register", (o) => auth.create(o), await csrf());
    session = "";

    // A captured answer can't be sent again: the challenge works once.
    const first = await send("/admin/passkey/signin/options", {});
    const { options } = (await first.json()) as { options: { challenge: string } };
    const handle = cookieOf(first, "cf_passkey");
    const answer = JSON.stringify(auth.get(options));
    // "Any passkey but this one" isn't a passkey, and asking that way uses the challenge up.
    const any = JSON.stringify({ ...auth.get(options), id: { $ne: "" } });
    const other = cookieOf(await send("/admin/passkey/signin/options", {}), "cf_passkey");
    expect((await send("/admin/passkey/signin", { credential: any }, other)).status).toBe(401);
    expect((await send("/admin/passkey/signin", { credential: answer }, handle)).status).toBe(200);
    expect((await send("/admin/passkey/signin", { credential: answer }, handle)).status).toBe(401);

    // Signed for a different site.
    expect((await ceremony("signin", (o) => auth.get(o, "http://evil.test"))).status).toBe(401);
    // A key that didn't check a face, fingerprint or PIN is only one factor.
    auth.verifiesUser = false;
    expect((await ceremony("signin", (o) => auth.get(o))).status).toBe(401);
    auth.verifiesUser = true;
    // A key this site has never seen.
    expect((await ceremony("signin", (o) => new SoftAuthenticator().get(o))).status).toBe(401);
    // Garbage.
    expect((await ceremony("signin", () => ({ id: "x" }))).status).toBe(401);
    // Sent from another site.
    expect((await send("/admin/passkey/signin/options", {}, "", "http://evil.test")).status).toBe(
      403,
    );
  });

  it("slows down repeated failures from one address, and nobody else", async () => {
    let visitor = "203.0.113.5";
    const site = app;
    app = new Hono();
    app.use(async (c, next) => {
      c.set("visitor" as never, visitor as never);
      await next();
    });
    app.route("/", site);
    for (let i = 0; i < 10; i++)
      expect((await ceremony("signin", (o) => new SoftAuthenticator().get(o))).status).toBe(401);
    expect((await send("/admin/passkey/signin/options", {})).status).toBe(429);
    visitor = "203.0.113.6";
    expect((await send("/admin/passkey/signin/options", {})).status).toBe(200);
  });

  it("doesn't count a link Claude opened as confirming it's you, once the owner has a passkey", async () => {
    const open = async (by: "owner" | "agent") => {
      const link = createLoginLink("s", "http://localhost", Date.now(), "/admin", by);
      const r = await app.request(link.replace("http://localhost", ""));
      return broker.sessions.isFresh(cookieOf(r, sessionCookie).split("=")[1] ?? "");
    };
    // With no passkey, a link is the only way in, so it counts.
    expect(await open("agent")).toBe(true);
    broker.passkeys.create(broker.principal(ownerPrincipal), {
      id: "k",
      publicKey: "k",
      counter: 0,
      name: "Key",
    });
    expect(await open("agent")).toBe(false);
    expect(await open("owner")).toBe(true);
  });

  it("a removed person's passkey stops working", async () => {
    await signInWithLink();
    const owner = broker.principal(ownerPrincipal);
    const token = broker.invites.create(owner, { name: "Sam", roles: ["editor"] });
    const { principal: sam, session: samSession } = broker.invites.accept(token);
    session = `cf_session=${samSession}`;
    const auth = new SoftAuthenticator();
    expect((await ceremony("register", (o) => auth.create(o), await csrf())).status).toBe(200);
    expect(broker.passkeys.find(owner, sam.id)).toHaveLength(1);
    broker.staff.remove(owner, sam.id);
    session = "";
    expect((await ceremony("signin", (o) => auth.get(o))).status).toBe(401);
  });

  it("only lets you confirm with your own passkey", async () => {
    await signInWithLink();
    const mine = new SoftAuthenticator();
    await ceremony("register", (o) => mine.create(o), await csrf());
    const owner = broker.principal(ownerPrincipal);
    const { session: samSession } = broker.invites.accept(
      broker.invites.create(owner, { name: "Sam", roles: ["editor"] }),
    );
    const ownerSession = session;
    session = `cf_session=${samSession}`;
    const samKey = new SoftAuthenticator();
    await ceremony("register", (o) => samKey.create(o), await csrf());
    // Sam can't use the owner's passkey to confirm Sam's session, or the other way round.
    session = ownerSession;
    expect((await ceremony("confirm", (o) => samKey.get(o), await csrf())).status).toBe(401);
    expect((await ceremony("confirm", (o) => mine.get(o), await csrf())).status).toBe(200);
  });

  it("asks for a passkey before giving someone access, then finishes what was started", async () => {
    await signInWithLink();
    const mine = new SoftAuthenticator();
    await ceremony("register", (o) => mine.create(o), await csrf());
    const owner = broker.principal(ownerPrincipal);
    time += 11 * 60_000;

    const token = await csrf();
    const invite = { _csrf: token, name: "Sam <b>", role: "manager" };
    const asked = await send("/admin/staff/invite", invite);
    expect(asked.status).toBe(403);
    const html = await asked.text();
    expect(html).toContain("Confirm it&#39;s you");
    // The same form waits behind the passkey, with what was typed kept as plain text.
    expect(html).toContain('action="/admin/staff/invite"');
    expect(html).toContain("Sam &lt;b&gt;");
    expect(html).not.toContain("Sam <b>");

    const stolen = session;
    const done = await ceremony("confirm", (o) => mine.get(o), token);
    expect(done.status).toBe(200);
    session = cookieOf(done, "cf_session");
    // A copy of the session taken earlier stops working instead of becoming confirmed.
    expect((await app.request("/admin", { headers: { cookie: stolen } })).status).toBe(401);
    // The page that was open still works.
    const sent = await send("/admin/staff/invite", invite);
    expect(sent.status).toBe(200);
    expect(await sent.text()).toContain("/admin/invite/");
    expect(broker.staff.find(owner)).toHaveLength(1);
  });

  it("keeps a typed key on the server while you confirm, then saves the form", async () => {
    const tested: string[] = [];
    app = new Hono();
    mountAdmin(app, {
      broker,
      secret: "s",
      agentId: "agent:claude-desktop",
      offsite: {
        sending: () => false,
        send: async () => {},
        check: async (account) => {
          tested.push(account.secretKey);
          return null;
        },
        list: async () => [],
        fetch: async () => "",
      },
    });
    await signInWithLink();
    const mine = new SoftAuthenticator();
    await ceremony("register", (o) => mine.create(o), await csrf());
    const owner = broker.principal(ownerPrincipal);
    const _csrf = await csrf();
    // Fetching the keys from the storage company took longer than the confirming lasts.
    time += 11 * 60_000;
    const path = "/admin/backups/storage/save";
    const typedSecret = "5ec7e7".repeat(11).slice(0, 64);
    const form = {
      _csrf,
      endpoint: `https://${"b".repeat(32)}.r2.cloudflarestorage.com`,
      bucket: "my-backups",
      accessKey: "a".repeat(32),
      secretKey: typedSecret,
      region: "",
    };
    const ask = async () => {
      const asked = await send(path, form);
      expect(asked.status).toBe(403);
      const html = await asked.text();
      expect(html).toContain(`action="${path}"`);
      expect(html).not.toContain(typedSecret);
      return /name="_held" value="([^"]+)"/.exec(html)?.[1] ?? "";
    };
    const first = await ask();
    const _held = await ask();
    expect(broker.offsite.get(owner)).toBeNull();

    const done = await ceremony("confirm", (o) => mine.get(o), _csrf);
    session = cookieOf(done, "cf_session");
    // Only the newest one waits, only for its own form, and only for the session that typed it.
    expect((await send(path, { _csrf, _held: first })).status).toBe(410);
    expect((await send("/admin/backups/key/confirm", { _csrf, _held })).status).toBe(410);
    const yours = session;
    await signInWithLink();
    expect((await send(path, { _csrf: await csrf(), _held })).status).toBe(410);
    session = yours;

    const saved = await send(path, { _csrf, _held });
    expect(saved.headers.get("location")).toBe("/admin/backups");
    expect(tested).toEqual([typedSecret]);
    expect(broker.offsite.get(owner)).toMatchObject({ bucket: "my-backups", region: "auto" });
    expect(broker.offsite.account("s")).toMatchObject({ secretKey: typedSecret });
    expect((await send(path, { _csrf, _held })).status).toBe(410);
  });

  it("asks before every change to access, code or the whole site, but not before everyday work", async () => {
    await signInWithLink();
    const owner = broker.principal(ownerPrincipal);
    const { principal: sam } = broker.invites.accept(
      broker.invites.create(owner, { name: "Sam", roles: ["editor"] }),
    );
    const post = broker.createDraft(owner, "posts", { title: "A", slug: "a" });
    time += 11 * 60_000;
    const _csrf = await csrf();
    const id = encodeURIComponent(sam.id);
    for (const [path, fields] of [
      [`/admin/staff/${id}/role`, { role: "manager" }],
      [`/admin/staff/${id}/link`, {}],
      [`/admin/staff/${id}/remove`, {}],
      [`/admin/staff/${id}/data`, {}],
      ["/admin/roles/save", { name: "Helper" }],
      ["/admin/roles/type/pages", { like: "posts" }],
      ["/admin/roles/permission", { role: "writer", table: "pages", can: "write", whose: "any" }],
      ["/admin/claude", { role: "editor" }],
      ["/admin/backups/restore", { confirm: "yes", name: "x" }],
    ] as [string, Record<string, string>][]) {
      const res = await send(path, { ...fields, _csrf });
      expect([path, res.status]).toEqual([path, 403]);
      // Without a passkey, the page says how to go on instead of leaving someone stuck.
      expect(await res.text()).toContain("new sign-in link");
    }
    expect(broker.staff.find(owner).find((p) => p.id === sam.id)?.roles).toEqual(["editor"]);
    expect((await send(`/admin/publish/${post.id}`, { _csrf })).status).toBe(302);
    expect((await send(`/admin/staff/${id}/signout`, { _csrf })).status).toBe(303);
    // A new sign-in link is enough.
    await signInWithLink();
    expect(
      (await send(`/admin/staff/${id}/role`, { role: "manager", _csrf: await csrf() })).status,
    ).toBe(303);
  });

  it("asks before the actions the owner chose, without losing what was typed", async () => {
    await signInWithLink();
    const owner = broker.principal(ownerPrincipal);
    const set = { ask: "publish posts", _csrf: await csrf() };
    expect((await send("/admin/roles/confirm", set)).status).toBe(302);
    time += 4 * 60_000;
    const first = await send("/admin/save/posts", {
      _csrf: set._csrf,
      title: "One",
      slug: "one",
      _then: "publish",
    });
    expect(first.status).toBe(302);
    time += 2 * 60_000;

    const asked = await send("/admin/save/posts", {
      _csrf: set._csrf,
      title: "Two",
      slug: "two",
      _then: "publish",
    });
    expect(asked.status).toBe(403);
    expect(await asked.text()).toContain("Confirm it&#39;s you");
    // The draft is kept, and only publishing is left.
    const two = broker.find(owner, "posts", { search: "Two", drafts: true })[0];
    expect(two?.status).toBe("draft");

    const bulk = await send("/admin/bulk/posts", {
      _csrf: set._csrf,
      action: "publish",
      ids: two?.id ?? "",
      confirm: "yes",
    });
    expect(bulk.status).toBe(403);
    expect(await bulk.text()).toContain("Confirm it&#39;s you");
    await signInWithLink();
    expect(
      (await send(`/admin/publish/${two?.id}`, { _csrf: await csrf() })).headers.get("location"),
    ).toContain("done=published");
  });

  it("gives several roles and a team at once, and keeps them all through confirming", async () => {
    await signInWithLink();
    const owner = broker.principal(ownerPrincipal);
    const sam = broker.invites.accept(
      broker.invites.create(owner, { name: "Sam", roles: ["reviewer"] }),
    );
    const post = async (path: string, fields: [string, string][]) =>
      app.request(path, {
        method: "POST",
        headers: { cookie: session, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([["_csrf", await csrf()], ...fields]),
      });
    const made = await post("/admin/teams/save", [
      ["label", "News"],
      ["role", "designer"],
      ["role", "writer"],
      ["member", sam.principal.id],
    ]);
    expect(made.headers.get("location")).toBe("/admin/teams?done=updated");
    const team = broker.teams.find(owner)[0];
    expect(team).toMatchObject({ roles: ["designer", "writer"], members: [{ name: "Sam" }] });
    const form = await app.request(`/admin/staff/${sam.principal.id}/access`, {
      headers: { cookie: session },
    });
    expect(await form.text()).toContain("Gives: Designer, Writer");

    time += 6 * 60_000;
    const asked = await post(`/admin/staff/${sam.principal.id}/role`, [
      ["role", "reviewer"],
      ["role", "editor"],
      ["team", team?.id ?? ""],
    ]);
    expect(asked.status).toBe(403);
    expect(broker.staff.find(owner).find((p) => p.name === "Sam")?.roles).toEqual(["reviewer"]);
  });

  it("walks a new owner from a passkey to their content and their site's name", async () => {
    await signInWithLink();
    const get = (path: string) => app.request(path, { headers: { cookie: session } });
    const first = await (await get("/admin/welcome")).text();
    expect(first).toContain("Add a passkey");
    expect(first).toContain('name="next" value="/admin/welcome"');
    expect(await (await get("/admin")).text()).toContain("Finish setting up your site");

    const second = await (await get("/admin/welcome?step=2")).text();
    expect(second).toContain("Are you moving from WordPress?");
    // A wrong address is explained in place, with what was typed still there.
    const wrong = await send("/admin/import", {
      _csrf: await csrf(),
      url: "http://127.0.0.1/",
      welcome: "1",
    });
    expect(wrong.status).toBe(400);
    const again = await wrong.text();
    expect(again).toContain("Are you moving from WordPress?");
    expect(again).toContain('value="http://127.0.0.1/"');

    expect(await (await get("/admin/welcome?step=3")).text()).toContain("data-guess-zone");
    const named = await send("/admin/welcome", {
      _csrf: await csrf(),
      title: "Bread & Co",
      timezone: "Europe/Paris",
    });
    expect(named.headers.get("location")).toBe("/admin/welcome?step=4");
    const site = broker.find(ownerPrincipal, "branding", { limit: 1 })[0];
    expect(site?.data).toMatchObject({ title: "Bread & Co", timezone: "Europe/Paris" });
    expect(await (await get("/admin/welcome?step=4")).text()).toContain("Write your first post");
    expect(await (await get("/admin")).text()).not.toContain("Finish setting up your site");
    // Back with a new link on a site that's set up: only the passkey is offered.
    expect((await get("/admin/welcome")).headers.get("location")).toBe("/admin/account?welcome=1");
  });

  it("keeps what's already set when the welcome step saves the site again", async () => {
    await signInWithLink();
    const site = broker.createDraft(ownerPrincipal, "branding", {
      title: "Old",
      homeTitle: "Kept",
      dateStyle: "31 Dec 2026",
    });
    broker.publish(ownerPrincipal, site.id);
    await send("/admin/welcome", { _csrf: await csrf(), title: "New" });
    expect(broker.find(ownerPrincipal, "branding", { limit: 1 })[0]?.data).toMatchObject({
      title: "New",
      homeTitle: "Kept",
      dateStyle: "31 Dec 2026",
    });
  });

  it("only goes on to pages of this admin after adding a passkey", async () => {
    await signInWithLink();
    const add = async (next: string) => {
      const auth = new SoftAuthenticator();
      const res = await ceremony("register", (o) => auth.create(o), await csrf(), { next });
      return ((await res.json()) as { next: string }).next;
    };
    expect(await add("https://evil.example/")).toBe("/admin");
    expect(await add("/admin/welcome")).toBe("/admin/welcome");
    const on = await app.request("/admin/welcome", { headers: { cookie: session } });
    expect(await on.text()).toContain("Are you moving from WordPress?");
  });
});
