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
  kind: "register" | "signin" | "confirm",
  answer: (o: { challenge: string }) => unknown,
  token = "",
) {
  const fields: Record<string, string> = token ? { _csrf: token } : {};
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
    expect(broker.passkeys(broker.principal(ownerPrincipal)).map((k) => k.name)).toEqual([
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

  it("slows down repeated failures", async () => {
    for (let i = 0; i < 10; i++)
      expect((await ceremony("signin", (o) => new SoftAuthenticator().get(o))).status).toBe(401);
    expect((await send("/admin/passkey/signin/options", {})).status).toBe(429);
  });

  it("doesn't count a link Claude opened as confirming it's you, once the owner has a passkey", async () => {
    const open = async (by: "owner" | "agent") => {
      const link = createLoginLink("s", "http://localhost", Date.now(), "/admin", by);
      const r = await app.request(link.replace("http://localhost", ""));
      return broker.sessionIsFresh(cookieOf(r, sessionCookie).split("=")[1] ?? "");
    };
    // With no passkey, a link is the only way in, so it counts.
    expect(await open("agent")).toBe(true);
    broker.addPasskey(broker.principal(ownerPrincipal), {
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
    const token = broker.createInvite(owner, { name: "Sam", role: "editor" });
    const { principal: sam, session: samSession } = broker.acceptInvite(token);
    session = `cf_session=${samSession}`;
    const auth = new SoftAuthenticator();
    expect((await ceremony("register", (o) => auth.create(o), await csrf())).status).toBe(200);
    expect(broker.passkeys(owner, sam.id)).toHaveLength(1);
    broker.removePerson(owner, sam.id);
    session = "";
    expect((await ceremony("signin", (o) => auth.get(o))).status).toBe(401);
  });

  it("only lets you confirm with your own passkey", async () => {
    await signInWithLink();
    const mine = new SoftAuthenticator();
    await ceremony("register", (o) => mine.create(o), await csrf());
    const owner = broker.principal(ownerPrincipal);
    const { session: samSession } = broker.acceptInvite(
      broker.createInvite(owner, { name: "Sam", role: "editor" }),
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
    const invite = { _csrf: token, name: "Sam <b>", role: "admin" };
    const asked = await send("/admin/people/invite", invite);
    expect(asked.status).toBe(403);
    const html = await asked.text();
    expect(html).toContain("Confirm it&#39;s you");
    // The same form waits behind the passkey, with what was typed kept as plain text.
    expect(html).toContain('action="/admin/people/invite"');
    expect(html).toContain("Sam &lt;b&gt;");
    expect(html).not.toContain("Sam <b>");

    const stolen = session;
    const done = await ceremony("confirm", (o) => mine.get(o), token);
    expect(done.status).toBe(200);
    session = cookieOf(done, "cf_session");
    // A copy of the session taken earlier stops working instead of becoming confirmed.
    expect((await app.request("/admin", { headers: { cookie: stolen } })).status).toBe(401);
    // The page that was open still works.
    const sent = await send("/admin/people/invite", invite);
    expect(sent.status).toBe(200);
    expect(await sent.text()).toContain("/admin/invite/");
    expect(broker.people(owner)).toHaveLength(1);
  });

  it("asks before every change to access, code or the whole site, but not before everyday work", async () => {
    await signInWithLink();
    const owner = broker.principal(ownerPrincipal);
    const { principal: sam } = broker.acceptInvite(
      broker.createInvite(owner, { name: "Sam", role: "editor" }),
    );
    const post = broker.createDraft(owner, "post", { title: "A", slug: "a" });
    time += 11 * 60_000;
    const _csrf = await csrf();
    const id = encodeURIComponent(sam.id);
    for (const [path, fields] of [
      [`/admin/people/${id}/role`, { role: "admin" }],
      [`/admin/people/${id}/link`, {}],
      [`/admin/people/${id}/remove`, {}],
      [`/admin/people/${id}/data`, {}],
      ["/admin/roles/save", { name: "Helper", p_write_post: "all" }],
      ["/admin/roles/type/post", { choice: "chosen" }],
      ["/admin/claude", { publish: "post" }],
      ["/admin/backups/restore", { confirm: "yes", name: "x" }],
    ] as [string, Record<string, string>][]) {
      const res = await send(path, { ...fields, _csrf });
      expect([path, res.status]).toEqual([path, 403]);
      // Without a passkey, the page says how to go on instead of leaving someone stuck.
      expect(await res.text()).toContain("new sign-in link");
    }
    expect(broker.people(owner).find((p) => p.id === sam.id)?.role).toBe("editor");
    expect((await send(`/admin/publish/${post.id}`, { _csrf })).status).toBe(302);
    expect((await send(`/admin/people/${id}/signout`, { _csrf })).status).toBe(303);
    // A new sign-in link is enough.
    await signInWithLink();
    expect(
      (await send(`/admin/people/${id}/role`, { role: "admin", _csrf: await csrf() })).status,
    ).toBe(303);
  });

  it("asks before the actions the owner chose, without losing what was typed", async () => {
    await signInWithLink();
    const owner = broker.principal(ownerPrincipal);
    const set = { ask: "content:publish:post", _csrf: await csrf() };
    expect((await send("/admin/roles/confirm", set)).status).toBe(302);
    time += 4 * 60_000;
    const first = await send("/admin/save/post", {
      _csrf: set._csrf,
      title: "One",
      slug: "one",
      _then: "publish",
    });
    expect(first.status).toBe(302);
    time += 2 * 60_000;

    const asked = await send("/admin/save/post", {
      _csrf: set._csrf,
      title: "Two",
      slug: "two",
      _then: "publish",
    });
    expect(asked.status).toBe(403);
    expect(await asked.text()).toContain("Confirm it&#39;s you");
    // The draft is kept, and only publishing is left.
    const two = broker.browse(owner, "post", { search: "Two" }).docs[0];
    expect(two?.status).toBe("draft");

    const bulk = await send("/admin/bulk/post", {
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

  it("gives several roles and a group at once, and keeps them all through confirming", async () => {
    await signInWithLink();
    const owner = broker.principal(ownerPrincipal);
    const sam = broker.acceptInvite(broker.createInvite(owner, { name: "Sam", role: "viewer" }));
    const post = async (path: string, fields: [string, string][]) =>
      app.request(path, {
        method: "POST",
        headers: { cookie: session, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([["_csrf", await csrf()], ...fields]),
      });
    const made = await post("/admin/groups/save", [
      ["name", "News"],
      ["role", "author"],
      ["role", "contributor"],
      ["member", sam.principal.id],
    ]);
    expect(made.headers.get("location")).toBe("/admin/groups?done=updated");
    const group = broker.groups(owner)[0];
    expect(group).toMatchObject({ roles: ["author", "contributor"], members: [{ name: "Sam" }] });
    const form = await app.request(`/admin/people/${sam.principal.id}/access`, {
      headers: { cookie: session },
    });
    expect(await form.text()).toContain("Gives: Author, Contributor");

    time += 6 * 60_000;
    const asked = await post(`/admin/people/${sam.principal.id}/role`, [
      ["role", "viewer"],
      ["role", "editor"],
      ["group", group?.id ?? ""],
    ]);
    expect(asked.status).toBe(403);
    expect(broker.people(owner).find((p) => p.name === "Sam")?.roles).toEqual(["viewer"]);
  });
});
