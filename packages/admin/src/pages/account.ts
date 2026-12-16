import {
  ContentFlurryError,
  commentNameLength,
  confirmMinutes,
  isContentFlurryError,
  problemFor,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import { when } from "../dates.ts";
import { deviceOf as device } from "../device.ts";
import { sessionCookie } from "../login-link.ts";
import { handleCookie } from "../passkey-tools.ts";
import { formData, from, json, problem } from "../session.ts";
import type { Admin } from "../tools.ts";
import { safeNext } from "./sign-in.ts";

const mySession = (c: Context) => getCookie(c, sessionCookie) ?? "";

/** Someone's own account and passkeys. */
export function accountRoutes(app: Hono, admin: Admin): void {
  const { hidden, broker, me, fail, page, button, csrf, passkeys, rp, cookieOpts, noteLimited } =
    admin;

  const publicNameCard = (c: Context, typed?: string, error?: string) => html`
    <section class="card" id="public-name">
      <h2>The name visitors see</h2>
      <p class="muted">It shows on posts you made and when you reply to comments. Use your name, a username or an email address. Until you choose one, your posts don't name you, and replies show your site's name with a badge such as "Author" or "Editor".</p>
      ${error ? html`<p class="warning" role="alert">${error}</p>` : ""}
      <form method="post" action="/admin/account/name" class="hook-form">${hidden(c)}
        <label>Public name <span class="muted">(you can leave it empty)</span> <input name="publicName" maxlength="${commentNameLength}" autocomplete="off" value="${typed ?? broker.publicName(me().id)}" ${error ? html`aria-invalid="true"` : ""} /></label>
        <p class="muted">Anyone on the internet can see it. A change shows on what's already there too. The author chosen on a post comes first.</p>
        <div class="actions"><button class="primary">Save</button></div></form>
    </section>`;
  app.post("/admin/account/name", (c) => {
    const typed = String(formData(c).publicName ?? "");
    try {
      broker.setPublicName(me(), typed);
      return c.redirect("/admin/account?done=public-name", 303);
    } catch (err) {
      if (!isContentFlurryError(err) || err.code !== "CF-COM001") return fail(c, err);
      return page(c, "Your account", publicNameCard(c, typed, err.message), 422);
    }
  });

  app.get("/admin/account", (c) => {
    const keys = broker.passkeys(me());
    const fresh = broker.sessionIsFresh(mySession(c));
    const welcome = c.req.query("welcome");
    return page(
      c,
      "Your account",
      html`<div class="page-head"><h1>Your account</h1><form method="post" action="/admin/logout" class="inline">${hidden(c)}<button>Sign out</button></form></div>
        ${
          welcome || !keys.length
            ? keys.length
              ? html`<p class="notice">Add a passkey on this device. If you lost one, remove it below so nobody else can use it.</p>`
              : html`<p class="notice">Welcome. Add a passkey now, so you can sign in again later with Face ID, Touch ID, Windows Hello or your phone.</p>`
            : ""
        }
        <section class="card" data-passkey-area>
          <h2>Passkeys</h2>
          <p class="muted">A passkey lets you sign in with your fingerprint, face or device PIN instead of a password. Add one on each device you use.</p>
          ${
            keys.length
              ? html`<ul class="list">${keys.map(
                  (
                    k,
                  ) => html`<li><div><strong>${k.name}</strong><div class="muted">Added ${when(k.createdAt)}${k.lastUsedAt ? `, last used ${when(k.lastUsedAt)}` : ", not used yet"}</div></div>
                    ${fresh ? button(c, `/admin/passkey/${encodeURIComponent(k.id)}/remove`, "Remove", "danger") : ""}</li>`,
                )}</ul>`
              : html`<p><strong>You have no passkeys yet.</strong> Without one, you'll need a new sign-in link each time.</p>`
          }
          ${
            fresh
              ? html`<form data-passkey-register hidden class="filters">
                  ${hidden(c)}
                  <label>Name for this passkey <input name="name" maxlength="100" value="${device(c) || "This device"}" /></label>
                  <button class="primary">Add a passkey</button>
                </form>`
              : html`<p>To add or remove a passkey, first confirm it's you.</p>
                ${keys.length ? html`<p><button data-passkey-signin="confirm" data-csrf="${csrf(c)}" hidden>Confirm with a passkey</button></p>` : html`<p class="muted">Ask the site owner for a new sign-in link, then come back here within ${confirmMinutes} minutes.</p>`}`
          }
          <p class="muted" data-passkey-status role="status"></p>
        </section>
        ${publicNameCard(c)}
        <section class="card">
          <h2>Your data</h2>
          <p class="muted">Everything this site holds about you: your account, passkey names, sign-ins, activity, and what you've written and uploaded.</p>
          <p>${button(c, "/admin/account/data", "Download your data")}</p>
        </section>
        <section class="card">
          <h2>Signed in</h2>
          <p>${button(c, `/admin/people/${encodeURIComponent(me().id)}/signout`, "Sign out everywhere")}</p>
        </section>`,
      200,
      false,
      "passkey",
    );
  });

  app.post("/admin/passkey/confirm/options", async (c) => {
    const { options, handle } = await passkeys.assertionOptions(rp(c), "confirm", me());
    setCookie(c, handleCookie, handle, {
      httpOnly: true,
      secure: cookieOpts.secure,
      sameSite: "Strict",
      path: "/admin/passkey",
      maxAge: 300,
    });
    return json(c, { options, handle: "" });
  });
  app.post("/admin/passkey/confirm", async (c) => {
    if (passkeys.limited(from(c))) {
      noteLimited(c, "passkey sign-in");
      return problem(c, problemFor(429, "Too many tries. Please wait ten minutes."));
    }
    let response: unknown;
    try {
      response = JSON.parse(String(formData(c).credential ?? ""));
    } catch {}
    const ok = await passkeys.verifyAssertion(
      rp(c),
      getCookie(c, handleCookie) ?? "",
      "confirm",
      response as never,
    );
    deleteCookie(c, handleCookie, { path: "/admin/passkey" });
    if (!ok) {
      passkeys.failed(from(c), `${me().name} couldn't confirm with a passkey`);
      return problem(c, problemFor(401, "That didn't match one of your passkeys."));
    }
    setCookie(
      c,
      sessionCookie,
      broker.confirmSession(mySession(c), ok.credentialId, ok.counter),
      cookieOpts,
    );
    return json(c, { next: "/admin/account" });
  });

  app.post("/admin/passkey/register/options", async (c) => {
    if (!broker.sessionIsFresh(mySession(c)))
      return problem(c, problemFor(403, "Confirm it's you first, then try again."));
    const { options, handle } = await passkeys.registrationOptions(rp(c), me());
    setCookie(c, handleCookie, handle, {
      httpOnly: true,
      secure: cookieOpts.secure,
      sameSite: "Strict",
      path: "/admin/passkey",
      maxAge: 300,
    });
    return json(c, { options, handle: "" });
  });
  app.post("/admin/passkey/register", async (c) => {
    if (!broker.sessionIsFresh(mySession(c)))
      return problem(c, problemFor(403, "Confirm it's you first, then try again."));
    const body = formData(c);
    let response: unknown;
    try {
      response = JSON.parse(String(body.credential ?? ""));
    } catch {}
    const ok = await passkeys.register(
      rp(c),
      getCookie(c, handleCookie) ?? "",
      me(),
      response as never,
      String(body.name ?? ""),
      (key) => broker.addPasskey(me(), key),
    );
    deleteCookie(c, handleCookie, { path: "/admin/passkey" });
    if (!ok)
      return problem(c, problemFor(400, "That passkey couldn't be added. Please try again."));
    return json(c, { next: body.next ? safeNext(String(body.next)) : "/admin/account" });
  });

  app.post("/admin/passkey/:id/remove", (c) => {
    try {
      const id = c.req.param("id");
      const mine = broker.passkeys(me()).some((k) => k.id === id);
      if (mine && !broker.sessionIsFresh(mySession(c)))
        return fail(
          c,
          new ContentFlurryError("CF-AUTH001", {
            principal: me().name,
            action: "remove a passkey without confirming it's you",
            permission: "a recent sign-in",
          }),
        );
      broker.removePasskey(me(), id);
      return c.redirect("/admin/account", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
}
