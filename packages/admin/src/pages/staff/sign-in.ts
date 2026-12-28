import { isContentFlurryError } from "@contentflurry/core";
import { problemFor } from "@contentflurry/errors";
import { checkToken } from "@contentflurry/security";
import { isTimeZone } from "@contentflurry/time-zones";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import { safeNext, stoppedHelp } from "../../admin-passkeys.ts";
import { shortDate, siteZone } from "../../dates.ts";
import { deviceOf as device } from "../../device.ts";
import { heldMinutes } from "../../frame.ts";
import { loginPurpose, ownerPrincipal, sessionCookie } from "../../login-link.ts";
import { from, problem, sameSite } from "../../session.ts";
import type { Admin } from "../../tools.ts";
import { emailSignInForm, emailSignInRoutes } from "./email-sign-in.ts";

/** Getting in: a passkey, a one-time link, or an invite. Then the check every other page goes through. */
export function signInRoutes(app: Hono, admin: Admin): void {
  const { passkeys, cookieOpts, broker, secret, now, page, csrf, takeHeld, signedIn, options } =
    admin;
  // Whoever signs in sees whose site it is: its logo, or its name.
  const brand = () => {
    const { title = "", logo = null } = options.site?.brand?.() ?? {};
    if (logo) return html`<img class="sign-in-logo" src="${logo.url}" alt="${title}" />`;
    return title ? html`<p class="sign-in-site">${title}</p>` : "";
  };

  const fromHere = (handler: (c: Context) => Response | Promise<Response>) => (c: Context) =>
    sameSite(c)
      ? handler(c)
      : problem(c, problemFor(403, "This form must be sent from the site itself."));
  app.post("/admin/passkey/signin/options", fromHere(passkeys.askToSignIn));
  app.post("/admin/passkey/signin", fromHere(passkeys.signIn));

  emailSignInRoutes(app, admin);

  app.get("/admin/login", (c) => {
    const n = c.req.query("n") ?? "";
    const t = c.req.query("t") ?? "";
    const byAgent = checkToken(secret, loginPurpose.agent, n, t, now());
    if (
      !n ||
      !(byAgent || checkToken(secret, loginPurpose.owner, n, t, now())) ||
      !broker.sessions.useLink(n, Number(t.split(".")[0]))
    ) {
      broker.sessions.failed("An expired, used or altered sign-in link was opened", from(c));
      return page(c, {
        title: "Sign-in link expired",
        heading: false,
        status: 403,
        body: html`<section class="card"><h1>This sign-in link has expired or was already used</h1>
        <p>Ask Claude to “open the ContentFlurry admin” for a new one.</p></section>`,
      });
    }
    // The link is the owner's (only Claude and the command line can make one).
    broker.principal(ownerPrincipal);
    setCookie(
      c,
      sessionCookie,
      // A link Claude opened says nothing about who is at the keyboard, so it doesn't count as
      // confirming, unless it's the only way the owner has to sign in.
      broker.sessions.start(
        ownerPrincipal.id,
        device(c),
        from(c),
        !byAgent || !broker.passkeys.ownerHasOne(),
      ),
      cookieOpts,
    );
    return c.redirect(safeNext(c.req.query("next")));
  });

  // An invite, or a sign-in link the owner made for someone. The token in the address is the secret;
  // it works once, so it's used only when the form is sent, not when the page is opened.
  app.get("/admin/invite/:token", (c) => {
    const info = broker.invites.get(c.req.param("token"));
    if (!info) return expiredLink(c);
    return page(c, {
      title: info.existing ? "Sign in" : "Join this site",
      heading: false,
      menu: false,
      body: html`<section class="card narrow">
        <h1>${info.existing ? `Sign in as ${info.name}` : "You're invited"}</h1>
        ${
          info.existing
            ? ""
            : html`<p>You'll be able to work on this site${info.teams.length ? ` in the ${info.teams.length === 1 ? "team" : "teams"} ${info.teams.join(", ")}` : ""}, with:</p>
              <dl class="roles">${info.roles.map(
                (r) => html`<dt>${r.name}</dt>
                <dd>${r.description}</dd>`,
              )}</dl>${info.endsAt ? html`<p>Your access ends after ${shortDate(info.endsAt)}.</p>` : ""}`
        }
        <form method="post">
          <button class="primary">${info.existing ? "Sign in" : "Join"}</button>
        </form>
      </section>`,
    });
  });
  app.post("/admin/invite/:token", async (c) => {
    if (!sameSite(c)) return expiredLink(c);
    const body = await c.req.parseBody();
    try {
      const { session } = broker.invites.accept(c.req.param("token"), {
        name: typeof body.name === "string" ? body.name : "",
        device: device(c),
        ip: from(c),
      });
      setCookie(c, sessionCookie, session, cookieOpts);
      return c.redirect("/admin/account?welcome=1", 303);
    } catch (err) {
      if (isContentFlurryError(err, "CF-AUTH012")) {
        broker.sessions.failed(
          "Someone whose access is paused or has ended tried to sign in",
          from(c),
        );
        return page(c, {
          title: "Sign in",
          heading: false,
          status: 403,
          body: html`<section class="card narrow"><h1>You can't sign in right now</h1><p>${stoppedHelp}</p></section>`,
        });
      }
      broker.sessions.failed("An expired or used invite link was sent", from(c));
      return expiredLink(c);
    }
  });
  const expiredLink = (c: Context) =>
    page(c, {
      title: "Link expired",
      heading: false,
      status: 403,
      body: html`<section class="card narrow"><h1>This link has expired or was already used</h1>
      <p>Ask the person who sent it for a new one.</p></section>`,
    });

  // Everything below needs a session; every change also needs the CSRF token and a same-origin request.
  app.use("/admin/*", async (c, next) => {
    // Line breaks and the like: parts of an address go back out in headers, which can't hold them.
    if (/%([01][0-9a-f]|7f)/i.test(new URL(c.req.url).pathname)) return c.notFound();
    const principal = broker.sessions.who(getCookie(c, sessionCookie) ?? "");
    if (!principal) {
      return page(c, {
        title: "Sign in",
        heading: false,
        status: 401,
        script: "passkey",
        body: html`<section class="card narrow" data-passkey-area>${brand()}<h1>Sign in to your site</h1>
        <p><button class="primary" data-passkey-signin hidden>Sign in with a passkey</button></p>
        <p class="muted" data-passkey-status role="status"></p>
        ${emailSignInForm(admin)}
        <p>Lost your passkey? Ask the site owner or a manager for a new sign-in link, then add a new passkey.</p>
        <p class="muted">Site owner: run <code>contentflurry setup-link</code> in a terminal where your site runs, or ask Claude
          to “open the ContentFlurry admin”.</p>
          </section>`,
      });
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
        return page(c, {
          title: "This form expired",
          heading: false,
          status: 403,
          body: html`<section class="card error" role="alert">
            <p class="eyebrow">Error 403</p>
            <h1>This form expired</h1>
            <p>Go back, reload the page and try again.</p>
          </section>`,
        });
      }
      const kept = typeof body._held === "string" ? takeHeld(c, body._held) : body;
      if (!kept)
        return page(c, {
          title: "Fill this in again",
          heading: false,
          status: 410,
          body: html`<section class="card error" role="alert">
            <h1>Please fill this in again</h1>
            <p>What you typed was kept for ${heldMinutes} minutes, and that has passed, or your site was restarted. Nothing was changed.</p>
            <div class="actions"><a class="button primary" href="${c.req.path.split("/").slice(0, 3).join("/")}">Start again</a></div>
          </section>`,
        });
      c.set("body" as never, kept as never);
    }
    const zone = broker.find(principal, "branding", { limit: 1 })[0]?.data.timezone;
    await siteZone.run(isTimeZone(zone) ? zone : undefined, () => signedIn.run(principal, next));
  });

  app.post("/admin/logout", (c) => {
    broker.sessions.end(getCookie(c, sessionCookie) ?? "", from(c));
    deleteCookie(c, sessionCookie, { path: "/" });
    return c.redirect("/admin");
  });
}
