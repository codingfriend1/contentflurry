import {
  checkToken,
  isContentFlurryError,
  isTimeZone,
  typeName as label,
  problemFor,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import { shortDate, siteZone } from "../dates.ts";
import { deviceOf as device } from "../device.ts";
import { heldMinutes } from "../frame.ts";
import { loginPurpose, ownerPrincipal, sessionCookie } from "../login-link.ts";
import { handleCookie } from "../passkey-tools.ts";
import { roleHelp } from "../role-words.ts";
import { from, json, problem, sameSite } from "../session.ts";
import type { Admin } from "../tools.ts";

// Only admin pages, so a crafted link can't send a signed-in owner somewhere else.
export const safeNext = (next: string | undefined) =>
  next && /^\/admin(\/[\w-]+)*$/.test(next) ? next : "/admin";

const stoppedHelp = "Your access is paused or has ended. Ask the site owner or an admin.";

/** Getting in: a passkey, a one-time link, or an invite. Then the check every other page goes through. */
export function signInRoutes(app: Hono, admin: Admin): void {
  const {
    passkeys,
    noteLimited,
    rp,
    cookieOpts,
    broker,
    secret,
    now,
    page,
    csrf,
    takeHeld,
    signedIn,
  } = admin;

  const usedNonces = new Set<string>();

  app.post("/admin/passkey/signin/options", async (c) => {
    if (!sameSite(c))
      return problem(c, problemFor(403, "This form must be sent from the site itself."));
    if (passkeys.limited(from(c))) {
      noteLimited(c, "passkey sign-in");
      return problem(c, problemFor(429, "Too many tries. Please wait ten minutes."));
    }
    const { options, handle } = await passkeys.assertionOptions(rp(c), "signin");
    setCookie(c, handleCookie, handle, {
      httpOnly: true,
      secure: cookieOpts.secure,
      sameSite: "Strict",
      path: "/admin/passkey",
      maxAge: 300,
    });
    return json(c, { options, handle: "" });
  });
  app.post("/admin/passkey/signin", async (c) => {
    if (!sameSite(c))
      return problem(c, problemFor(403, "This form must be sent from the site itself."));
    if (passkeys.limited(from(c))) {
      noteLimited(c, "passkey sign-in");
      return problem(c, problemFor(429, "Too many tries. Please wait ten minutes."));
    }
    const body = await c.req.parseBody();
    let response: unknown;
    try {
      response = JSON.parse(String(body.credential ?? ""));
    } catch {}
    const ok = await passkeys.verifyAssertion(
      rp(c),
      getCookie(c, handleCookie) ?? "",
      "signin",
      response as never,
    );
    deleteCookie(c, handleCookie, { path: "/admin/passkey" });
    if (!ok) {
      passkeys.failed(from(c), "A passkey sign-in didn't match a passkey on this site");
      return json(
        c,
        { message: "That passkey isn't set up for this site. Ask the owner for a sign-in link." },
        401,
      );
    }
    let session: string;
    try {
      session = broker.signInWithPasskey(ok.credentialId, ok.counter, device(c), from(c));
    } catch (err) {
      if (!isContentFlurryError(err) || err.code !== "CF-AUTH012") throw err;
      broker.recordFailedSignIn(
        "Someone whose access is paused or has ended tried to sign in",
        from(c),
      );
      return json(c, { message: stoppedHelp }, 403);
    }
    setCookie(c, sessionCookie, session, cookieOpts);
    return json(c, { next: "/admin" });
  });

  app.get("/admin/login", (c) => {
    const n = c.req.query("n") ?? "";
    const t = c.req.query("t") ?? "";
    const byAgent = checkToken(secret, loginPurpose.agent, n, t, now());
    if (
      !n ||
      usedNonces.has(n) ||
      !(byAgent || checkToken(secret, loginPurpose.owner, n, t, now()))
    ) {
      broker.recordFailedSignIn("An expired, used or altered sign-in link was opened", from(c));
      return page(
        c,
        "Sign-in link expired",
        html`<section class="card"><h1>This sign-in link has expired or was already used</h1>
        <p>Ask Claude to “open the ContentFlurry admin” for a new one.</p></section>`,
        403,
      );
    }
    usedNonces.add(n);
    // The link is the owner's (only Claude and the command line can make one).
    broker.principal(ownerPrincipal);
    setCookie(
      c,
      sessionCookie,
      // A link Claude opened says nothing about who is at the keyboard, so it doesn't count as
      // confirming, unless it's the only way the owner has to sign in.
      broker.startSession(
        ownerPrincipal.id,
        device(c),
        from(c),
        !byAgent || !broker.ownerHasPasskey(),
      ),
      cookieOpts,
    );
    return c.redirect(safeNext(c.req.query("next")));
  });

  // An invite, or a sign-in link the owner made for someone. The token in the address is the secret;
  // it works once, so it's used only when the form is sent, not when the page is opened.
  app.get("/admin/invite/:token", (c) => {
    const info = broker.inviteInfo(c.req.param("token"));
    if (!info) return expiredLink(c);
    return page(
      c,
      info.existing ? "Sign in" : "Join this site",
      html`<section class="card narrow">
        <h1>${info.existing ? `Sign in as ${info.name}` : "You're invited"}</h1>
        ${
          info.existing
            ? ""
            : html`<p>You'll be able to work on this site${info.groups.length ? ` in the ${info.groups.length === 1 ? "group" : "groups"} ${info.groups.join(", ")}` : ""}, with:</p>
              <dl class="roles">${info.roles.map((r) => html`<dt>${r.name ?? label(r.id)}</dt><dd>${r.name ? r.description : (roleHelp[r.id] ?? "")}</dd>`)}</dl>${info.endsAt ? html`<p>Your access ends after ${shortDate(info.endsAt)}.</p>` : ""}`
        }
        <form method="post">
          <button class="primary">${info.existing ? "Sign in" : "Join"}</button>
        </form>
      </section>`,
      200,
      false,
      false,
      false,
    );
  });
  app.post("/admin/invite/:token", async (c) => {
    if (!sameSite(c)) return expiredLink(c);
    const body = await c.req.parseBody();
    try {
      const { session } = broker.acceptInvite(c.req.param("token"), {
        name: typeof body.name === "string" ? body.name : "",
        device: device(c),
        ip: from(c),
      });
      setCookie(c, sessionCookie, session, cookieOpts);
      return c.redirect("/admin/account?welcome=1", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH012") {
        broker.recordFailedSignIn(
          "Someone whose access is paused or has ended tried to sign in",
          from(c),
        );
        return page(
          c,
          "Sign in",
          html`<section class="card narrow"><h1>You can't sign in right now</h1><p>${stoppedHelp}</p></section>`,
          403,
        );
      }
      broker.recordFailedSignIn("An expired or used invite link was sent", from(c));
      return expiredLink(c);
    }
  });
  const expiredLink = (c: Context) =>
    page(
      c,
      "Link expired",
      html`<section class="card narrow"><h1>This link has expired or was already used</h1>
      <p>Ask the person who sent it for a new one.</p></section>`,
      403,
    );

  // Everything below needs a session; every change also needs the CSRF token and a same-origin request.
  app.use("/admin/*", async (c, next) => {
    // Line breaks and the like: parts of an address go back out in headers, which can't hold them.
    if (/%([01][0-9a-f]|7f)/i.test(new URL(c.req.url).pathname)) return c.notFound();
    const principal = broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "");
    if (!principal) {
      return page(
        c,
        "Sign in",
        html`<section class="card narrow" data-passkey-area><h1>Sign in to your site</h1>
        <p><button class="primary" data-passkey-signin hidden>Sign in with a passkey</button></p>
        <p class="muted" data-passkey-status role="status"></p>
        <p>Lost your passkey? Ask the site owner or an admin for a new sign-in link, then add a new passkey.</p>
        <p class="muted">Site owner: run <code>contentflurry setup-link</code> in a terminal where your site runs, or ask Claude to “open the ContentFlurry admin”.</p></section>`,
        401,
        false,
        "passkey",
      );
    }
    // For the server's request log: who made this request, refused or not.
    c.set("actor" as never, principal.id as never);
    if (c.req.method === "POST") {
      const body = await c.req.parseBody({ all: true });
      const sameOrigin = sameSite(c);
      if (!sameOrigin || body._csrf !== csrf(c)) {
        broker.recordSecurity({
          action: "request.refused",
          principalId: principal.id,
          target: new URL(c.req.url).pathname,
          summary: sameOrigin
            ? "A form was sent with an expired or missing check"
            : "A form was sent from another site",
          ip: from(c),
        });
        return page(
          c,
          "This form expired",
          html`<section class="card error" role="alert">
            <p class="eyebrow">Error 403</p>
            <h1>This form expired</h1>
            <p>Go back, reload the page and try again.</p>
          </section>`,
          403,
        );
      }
      const kept = typeof body._held === "string" ? takeHeld(c, body._held) : body;
      if (!kept)
        return page(
          c,
          "Fill this in again",
          html`<section class="card error" role="alert">
            <h1>Please fill this in again</h1>
            <p>What you typed was kept for ${heldMinutes} minutes, and that has passed, or your site was restarted. Nothing was changed.</p>
            <div class="actions"><a class="button primary" href="${c.req.path.split("/").slice(0, 3).join("/")}">Start again</a></div>
          </section>`,
          410,
        );
      c.set("body" as never, kept as never);
    }
    const zone = broker.query(principal, "site", { limit: 1 })[0]?.data.timezone;
    await siteZone.run(isTimeZone(zone) ? zone : undefined, () => signedIn.run(principal, next));
  });

  app.post("/admin/logout", (c) => {
    broker.endSession(getCookie(c, sessionCookie) ?? "", from(c));
    deleteCookie(c, sessionCookie, { path: "/" });
    return c.redirect("/admin");
  });
}
