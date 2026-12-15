import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Broker, openDatabase } from "@contentflurry/core";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createLoginLink, mountAdmin, ownerPrincipal } from "../src/index.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

let broker: Broker;
let app: Hono;
let session: string;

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
  broker = new Broker({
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
});
