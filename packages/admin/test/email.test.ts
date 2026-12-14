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
let sent: { to: string; subject: string; text: string }[];
const lastCode = () => /\b(\d{6})\b/.exec(sent.at(-1)?.subject ?? "")?.[1] ?? "";

async function csrf() {
  const res = await app.request("/admin/account", { headers: { cookie: session } });
  return /name="_csrf" value="([^"]+)"/.exec(await res.text())?.[1] ?? "";
}

async function send(path: string, fields: Record<string, string>, origin = "http://localhost") {
  return app.request(path, {
    method: "POST",
    body: new URLSearchParams(fields),
    headers: {
      cookie: session,
      "content-type": "application/x-www-form-urlencoded",
      origin,
      host: "localhost",
    },
  });
}

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-admin-mail-"));
  sent = [];
  broker = new Broker({
    db: openDatabase(":memory:"),
    mailFile: join(dir, "mail.json"),
    sendMail: async (_s, m) => {
      sent.push(m);
    },
  });
  app = new Hono();
  mountAdmin(app, { broker, secret: "s", agentId: "agent:claude-desktop" });
  const link = new URL(createLoginLink("s", "http://localhost"));
  session =
    (await app.request(link.pathname + link.search)).headers.get("set-cookie")?.split(";")[0] ?? "";
});

describe("email in the admin", () => {
  it("sets up email, confirms the owner's address, then signs in with a code", async () => {
    // Before email is set up, the sign-in page doesn't offer codes.
    expect(await (await app.request("/admin")).text()).not.toContain("Sign in with an email code");

    await send("/admin/settings/email", {
      _csrf: await csrf(),
      host: "smtp.example.com",
      port: "587",
      security: "starttls",
      user: "u",
      password: "p",
      from: "Site <hi@example.com>",
    });
    expect(
      await (await app.request("/admin/settings/email", { headers: { cookie: session } })).text(),
    ).not.toContain('value="p"');

    await send("/admin/account/email", { _csrf: await csrf(), email: "owner@example.com" });
    expect(sent.at(-1)?.to).toBe("owner@example.com");
    await send("/admin/account/email/confirm", { _csrf: await csrf(), code: lastCode() });
    expect(broker.emailOf(ownerPrincipal.id)).toBe("owner@example.com");

    // Signed out: ask for a code, then use it.
    session = "";
    const page = await (await app.request("/admin")).text();
    expect(page).toContain("Sign in with an email code");
    const asked = await send("/admin/code/send", { email: "owner@example.com" });
    expect(await asked.text()).toContain("Check your email");
    await new Promise((r) => setTimeout(r, 10));
    const wrong = await send("/admin/code/signin", {
      email: "owner@example.com",
      code: lastCode() === "123456" ? "654321" : "123456",
    });
    expect(wrong.status).toBe(401);
    const ok = await send("/admin/code/signin", { email: "owner@example.com", code: lastCode() });
    expect(ok.status).toBe(303);
    session = ok.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect((await app.request("/admin/account", { headers: { cookie: session } })).status).toBe(
      200,
    );
    // A code only opens the account page, to add a passkey.
    const elsewhere = await app.request("/admin/content/post", { headers: { cookie: session } });
    expect(elsewhere.status).toBe(303);
    expect(elsewhere.headers.get("location")).toBe("/admin/account");
    const key = new SoftAuthenticator();
    const opts = await send("/admin/passkey/register/options", { _csrf: await csrf() });
    const { options } = (await opts.json()) as { options: { challenge: string } };
    const handle =
      opts.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c?.startsWith("cf_passkey=")) ?? "";
    const added = await app.request("/admin/passkey/register", {
      method: "POST",
      body: new URLSearchParams({
        _csrf: await csrf(),
        name: "Key",
        credential: JSON.stringify(key.create(options)),
      }),
      headers: {
        cookie: `${session}; ${handle}`,
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
    });
    expect(added.status).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
    expect(sent.at(-1)?.subject).toBe("A passkey was added to your account");
    expect(
      (await app.request("/admin/content/post", { headers: { cookie: session } })).status,
    ).toBe(200);

    // Now that the owner has a passkey, codes are off for them: the email says so, with no code.
    session = "";
    await send("/admin/code/send", { email: "owner@example.com" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sent.at(-1)?.subject).toBe("Signing in to your site");
    expect(sent.at(-1)?.text).not.toMatch(/\b\d{6}\b/);
    session = `cf_session=${broker.startSession(ownerPrincipal.id)}`;
  });

  it("answers the same for unknown addresses and refuses other sites", async () => {
    broker.setMailSettings(broker.principal(ownerPrincipal), {
      host: "h.example.com",
      port: "587",
      security: "starttls",
      user: "",
      password: "",
      from: "a@example.com",
    });
    session = "";
    const res = await send("/admin/code/send", { email: "nobody@example.com" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("If <strong>nobody@example.com</strong> belongs to someone");
    expect(sent).toHaveLength(0);
    expect(
      (await send("/admin/code/send", { email: "x@example.com" }, "http://evil.test")).status,
    ).toBe(403);
  });

  it("keeps email settings to people who manage the site", async () => {
    const owner = broker.principal(ownerPrincipal);
    const { session: editorSession } = broker.acceptInvite(
      broker.createInvite(owner, { name: "Eve", role: "editor" }),
    );
    session = `cf_session=${editorSession}`;
    expect(
      await (await app.request("/admin/settings/email", { headers: { cookie: session } })).text(),
    ).toContain("not allowed");
  });
});
