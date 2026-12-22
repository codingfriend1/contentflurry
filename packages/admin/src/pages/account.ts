import {
  ContentFlurryError,
  commentNameLength,
  confirmMinutes,
  isContentFlurryError,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { html } from "hono/html";
import { when } from "../dates.ts";
import { deviceOf as device } from "../device.ts";
import { sessionCookie } from "../login-link.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";
import { accountEmailRoutes, emailSignInCard } from "./email-sign-in.ts";

const mySession = (c: Context) => getCookie(c, sessionCookie) ?? "";

/** Someone's own account and passkeys. */
export function accountRoutes(app: Hono, admin: Admin): void {
  const { hidden, broker, me, fail, page, button, csrf, passkeys, options } = admin;

  const publicNameCard = (c: Context, typed?: string, error?: string) => html`
    <section class="card" id="public-name">
      <h2>The name visitors see</h2>
      <p class="muted">It shows on posts you made and when you reply to comments.
        Use your name, a username or an email address. ${
          broker.staff.publicName(me().id)
            ? ""
            : html`Until you choose
        one, your posts say “${broker.staff.byline(me().id)}”, your role here, and replies show your site's name.`
        }</p>
      ${error ? html`<p class="warning" role="alert">${error}</p>` : ""}
      <form method="post" action="/admin/account/name" class="hook-form">${hidden(c)}
        <label>Public name <span class="muted">(you can leave it empty)</span> <input name="publicName" maxlength="${commentNameLength}" autocomplete="off" value="${typed ?? broker.staff.publicName(me().id)}" ${error ? html`aria-invalid="true"` : ""} /></label>
        <p class="muted">Anyone on the internet can see it. A change shows on what's already there too.</p>
        <div class="actions"><button class="primary">Save</button></div></form>
    </section>`;
  app.post("/admin/account/name", (c) => {
    const typed = String(formData(c).publicName ?? "");
    try {
      broker.staff.setPublicName(me(), typed);
      return c.redirect("/admin/account?done=public-name", 303);
    } catch (err) {
      if (!isContentFlurryError(err, "CF-COM001")) return fail(c, err);
      return page(c, {
        title: "Your account",
        status: 422,
        body: publicNameCard(c, typed, err.message),
      });
    }
  });

  accountEmailRoutes(app, admin);

  app.get("/admin/account", (c) => {
    const keys = broker.passkeys.find(me());
    const fresh = broker.sessions.isFresh(mySession(c));
    const welcome = c.req.query("welcome");
    return page(c, {
      title: "Your account",
      actions: button(c, "/admin/logout", "Sign out"),
      script: "passkey",
      body: html`${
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
                  (k) => html`<li>
                    <div><strong>${k.name}</strong>
                    <div class="muted">Added ${when(k.createdAt)}${k.lastUsedAt ? `, last used ${when(k.lastUsedAt)}` : ", not used yet"}</div>
                    </div>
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
        ${emailSignInCard(admin, c)}
        ${publicNameCard(c)}
        <section class="card">
          <h2>Your data</h2>
          <p class="muted">Everything this site holds about you: your account, passkey names, sign-ins, activity, and what you've written and uploaded.</p>
          <p>${button(c, "/admin/account/data", "Download your data")}</p>
        </section>
        ${
          options.api
            ? html`<section class="card">
          <h2>For developers</h2>
          <p><a href="/admin/api">See and try the API</a>, with what your role allows.</p>
          </section>`
            : ""
        }
        <section class="card">
          <h2>Signed in</h2>
          <p>${button(c, `/admin/staff/${encodeURIComponent(me().id)}/signout`, "Sign out everywhere")}</p>
        </section>`,
    });
  });

  app.post("/admin/passkey/confirm/options", passkeys.askToConfirm);
  app.post("/admin/passkey/confirm", passkeys.confirm);
  app.post("/admin/passkey/register/options", passkeys.askToAdd);
  app.post("/admin/passkey/register", passkeys.add);
  app.post("/admin/passkey/:id/remove", (c) => {
    const id = c.req.param("id");
    const mine = broker.passkeys.find(me()).some((k) => k.id === id);
    if (mine && !broker.sessions.isFresh(mySession(c)))
      return fail(
        c,
        new ContentFlurryError("CF-AUTH001", {
          principal: me().name,
          action: "remove a passkey without confirming it's you",
          permission: "a recent sign-in",
        }),
      );
    broker.passkeys.remove(me(), id);
    return c.redirect("/admin/account", 303);
  });
}
