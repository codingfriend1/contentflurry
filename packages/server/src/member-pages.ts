import { deviceOf, passkeyJs, passkeyRequests } from "@contentflurry/admin";
import {
  type Broker,
  ContentFlurryError,
  checkToken,
  codeMinutes,
  isContentFlurryError,
  type MemberMail,
  type MemberSession,
  memberConfirmMinutes,
  problemFor,
  sessionDays,
  sign,
  signedToken,
  verify,
} from "@contentflurry/core";
import type { Context, Hono, Next } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import { commentPages, heldCookie } from "./comment-pages.ts";
import { sendProblem } from "./errors.ts";
import type { Letter } from "./mail.ts";
import { daysText } from "./member-letters.ts";
import { visitorOf } from "./visitors.ts";

export const memberCookie = "cf_member";
/** Remembers, in this browser only, which code is being waited for and where to go afterwards. */
const tryCookie = "cf_member_code";
const helpPurpose = "member-help";
const helpHours = 24;

const capital = (text: string) => `${text[0]?.toUpperCase()}${text.slice(1)}`;

type Html = ReturnType<typeof html>;
type Purpose = "signin" | "confirm" | "address";
interface Waiting {
  handle: string;
  email: string;
  purpose: Purpose;
  next: string;
}

/** Only pages of this site, so a crafted link can't send someone elsewhere once they've signed in. */
export function safeReturn(path: string | undefined): string {
  if (!path || path.length > 1000 || !/^\/(?![/\\])[^\\\s]*$/.test(path)) return "/account";
  return /^\/account\/(sign-in|code|link|confirm|sign-out|help)/.test(path) ? "/account" : path;
}

export const helpLink = (secret: string, siteUrl: string, id: string) =>
  `${siteUrl}/account/help?${new URLSearchParams({
    m: id,
    t: signedToken(secret, helpPurpose, id, Date.now() + helpHours * 3_600_000),
  })}`;

/**
 * Where members sign in and look after their account (D-087). Everything works without scripts
 * except passkeys, which are the browser's own. While members are off, none of these pages exist and
 * the site can have its own at the same address.
 */
export function memberPages(
  app: Hono,
  options: {
    broker: Broker;
    secret: string;
    publicUrl: string | undefined;
    siteName: () => string;
    css: () => string;
    /** Send one email now. Returns why it didn't work, or null. */
    send: (letter: Letter) => Promise<string | null>;
    letter: (mail: MemberMail) => Letter;
    /** Send waiting notices without holding up the page. */
    flush: () => void;
  },
): void {
  const { broker, secret } = options;
  const members = broker.members;
  const publicOrigin = options.publicUrl ? new URL(options.publicUrl).origin : undefined;
  const originOf = (c: Context) => publicOrigin ?? new URL(c.req.url).origin;
  const secure = publicOrigin?.startsWith("https:") ?? false;
  const cookie = (maxAge: number, path = "/account") => ({
    httpOnly: true,
    secure,
    // Lax, so a link to a private page works from an email. Forms are checked separately.
    sameSite: "Lax" as const,
    path,
    maxAge,
  });
  const tokenOf = (c: Context) => getCookie(c, memberCookie) ?? "";
  const sessionOf = (c: Context) => members.session(tokenOf(c));
  const keepSession = (c: Context, token: string) =>
    setCookie(c, memberCookie, token, cookie(sessionDays * 86_400, "/"));
  const from = visitorOf;

  // ---------- the page around everything ----------

  const page = (
    c: Context,
    title: string,
    body: Html | Html[],
    extra: { status?: number; wide?: boolean; passkey?: boolean } = {},
  ) => {
    const name = options.siteName();
    return c.html(
      html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${title} · ${name}</title>
    <link rel="stylesheet" href="/account/style.css" />
    ${extra.passkey ? html`<script src="/account/passkey.js" data-base="/account/passkey" defer></script>` : ""}
  </head>
  <body>
    <header class="top"><a href="/">${name}</a></header>
    <main class="${extra.wide ? "wide" : ""}">${body}</main>
  </body>
</html>`,
      (extra.status ?? 200) as 200,
      {
        "Content-Security-Policy":
          "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    );
  };
  const oops = (err: unknown): Html => {
    if (!isContentFlurryError(err)) throw err;
    // "Add a passkey first" alone reads better here than "That can't be done: add a passkey first".
    const [, reason] = /^That can't be done: (.+)$/.exec(err.message) ?? [];
    return html`<p class="error" role="alert">${reason ? capital(reason) : `${err.message} ${err.fix}`}</p>`;
  };

  // ---------- checks around every page ----------

  type Handler = (c: Context) => Response | Promise<Response>;
  const on = (handler: Handler) => (c: Context, next: Next) =>
    members.settings() ? handler(c) : next();
  const talks = () => broker.comments.settings() !== null;
  /** Forms only from this site. A browser always says where one came from. */
  const form = (
    handler: (c: Context, body: Record<string, string>) => Response | Promise<Response>,
  ) =>
    on(async (c) => {
      const origin = c.req.header("origin");
      const host = c.req.header("host") ?? new URL(c.req.url).host;
      if (!origin || !URL.canParse(origin) || new URL(origin).host !== host)
        return sendProblem(c, problemFor(403, "This form must be sent from the site itself."));
      const body: Record<string, string> = {};
      for (const [k, v] of Object.entries(await c.req.parseBody()))
        if (typeof v === "string") body[k] = v;
      return handler(c, body);
    });
  const toSignIn = (c: Context, next: string) =>
    c.redirect(`/account/sign-in?next=${encodeURIComponent(next)}`, 303);
  const toConfirm = (c: Context, next: string) =>
    c.redirect(`/account/confirm?next=${encodeURIComponent(next)}`, 303);
  const here = (c: Context) => {
    const url = new URL(c.req.url);
    return url.pathname + url.search;
  };
  const csrf = (s: MemberSession) => sign(secret, `member-csrf:${s.name}`);
  const hidden = (s: MemberSession, next?: string) =>
    html`<input type="hidden" name="_csrf" value="${csrf(s)}" />${next ? html`<input type="hidden" name="next" value="${next}" />` : ""}`;
  type Mine = (c: Context, s: MemberSession) => Response | Promise<Response>;
  /** A page for someone who is signed in, and with `sure`, only if they proved who they are lately. */
  const mine = (handler: Mine, sure = false) =>
    on((c) => {
      const s = sessionOf(c);
      if (!s) return toSignIn(c, here(c));
      return sure && !s.fresh ? toConfirm(c, here(c)) : handler(c, s);
    });
  /** The same for a form. `at` is the page it's on, to come back to after confirming. */
  const change = (
    at: string,
    handler: (
      c: Context,
      s: MemberSession,
      body: Record<string, string>,
    ) => Response | Promise<Response>,
    sure = true,
  ) =>
    form((c, body) => {
      const s = sessionOf(c);
      if (!s) return toSignIn(c, at);
      if (!verify(secret, `member-csrf:${s.name}`, body._csrf ?? ""))
        return sendProblem(
          c,
          problemFor(403, "This form expired. Go back, reload the page and try again."),
        );
      return sure && !s.fresh ? toConfirm(c, at) : handler(c, s, body);
    });

  // ---------- codes ----------

  const remember = (c: Context, w: Waiting) =>
    setCookie(
      c,
      tryCookie,
      Buffer.from(JSON.stringify(w)).toString("base64url"),
      cookie(codeMinutes * 60),
    );
  const waitingFor = (c: Context): Waiting | null => {
    try {
      const w = JSON.parse(
        Buffer.from(getCookie(c, tryCookie) ?? "", "base64url").toString(),
      ) as Waiting;
      return typeof w.handle === "string" && typeof w.email === "string"
        ? {
            handle: w.handle,
            email: w.email.slice(0, 254),
            purpose:
              (["signin", "confirm", "address"] as const).find((p) => p === w.purpose) ?? "signin",
            next: safeReturn(w.next),
          }
        : null;
    } catch {
      return null;
    }
  };
  /** Ask for a code of any kind, send whatever email that leads to, and wait for it to be typed. */
  const ask = async (c: Context, purpose: Purpose, email: string, next: string) => {
    const token = tokenOf(c);
    const { handle, mail } =
      purpose === "signin"
        ? members.askToSignIn(email, from(c))
        : purpose === "confirm"
          ? members.askToConfirm(token, from(c))
          : members.askToChangeAddress(token, email, from(c));
    if (mail.data.link) mail.data.next = next;
    const problem = await options.send(options.letter(mail));
    if (problem)
      throw new ContentFlurryError("CF-MEM009", {
        reason: "the email couldn't be sent. Check the address, or try again in a few minutes",
      });
    remember(c, { handle, email: mail.to, purpose, next });
  };

  const signInPage = (c: Context, next: string, email = "", error?: Html, status = 200) => {
    const anyone = members.settings()?.join === "anyone";
    return page(
      c,
      "Sign in",
      html`<section class="card" data-passkey-area>
        <h1>Sign in</h1>
        ${next === "/account" ? "" : html`<p class="soft">${next.startsWith("/account/comment?") && getCookie(c, heldCookie) ? "Your comment is ready. Confirm your email address to post it. It's never shown." : "The page you're opening is for members."}</p>`}
        ${error ?? ""}
        <form method="post" action="/account/code">
          <input type="hidden" name="next" value="${next}" />
          <label for="email">Email</label>
          <input id="email" name="email" type="email" required maxlength="254" autocomplete="username webauthn" inputmode="email" autocapitalize="none" spellcheck="false" value="${email}" ${error ? html`aria-invalid="true"` : ""} autofocus />
          <button class="main">Sign in by email</button>
        </form>
        <p class="or" data-passkey-only hidden>or</p>
        <button type="button" data-passkey-signin data-passkey-autofill data-next="${next}" hidden>Use a passkey</button>
        <p class="soft status" data-passkey-status role="status"></p>
        <p class="soft status">${anyone ? "New here? Do the same: your account is made when you sign in. " : "Accounts here are for people who have been added. "}We keep your email address${talks() ? ", the comments you write," : ""} and nothing else about you.</p>
      </section>`,
      { passkey: true, status },
    );
  };
  const codePage = (c: Context, w: Waiting, error?: Html, again = false) => {
    const title = {
      signin: "Enter your code",
      confirm: "Confirm it's you",
      address: "Confirm your new address",
    }[w.purpose];
    return page(
      c,
      title,
      html`<section class="card">
        <h1>${title}</h1>
        <p>We sent an email to <span class="who">${w.email}</span>. Type in the code from it${w.purpose === "signin" ? ", or press the button in it" : ""}.</p>
        ${error ?? (again ? html`<p class="done" role="status">We sent a new one. Only the newest code works.</p>` : "")}
        <form method="post" action="/account/code/check">
          <label for="code">Code</label>
          <input class="code" id="code" name="code" required autocomplete="one-time-code" inputmode="numeric" maxlength="20" spellcheck="false" ${error ? html`aria-invalid="true"` : ""} autofocus />
          <p class="soft hint">8 digits. It works for ${codeMinutes} minutes. No email yet? Look in your spam folder.</p>
          <button class="main">Continue</button>
        </form>
        <div class="links">
          <form method="post" action="/account/code/again"><button>Send a new code</button></form>
          <a href="${w.purpose === "signin" ? `/account/sign-in?next=${encodeURIComponent(w.next)}` : w.purpose === "address" ? "/account/email" : "/account"}">${w.purpose === "confirm" ? "Cancel" : "Use a different address"}</a>
        </div>
      </section>`,
      { status: error ? 422 : 200 },
    );
  };

  app.get(
    "/account/style.css",
    on((c) =>
      c.body(options.css(), 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      }),
    ),
  );
  app.get(
    "/account/passkey.js",
    on((c) =>
      c.body(passkeyJs, 200, {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      }),
    ),
  );

  app.get(
    "/account/sign-in",
    on((c) => {
      const next = safeReturn(c.req.query("next"));
      return sessionOf(c) ? c.redirect(next, 303) : signInPage(c, next);
    }),
  );
  app.post(
    "/account/code",
    form(async (c, body) => {
      const next = safeReturn(body.next);
      try {
        await ask(c, "signin", body.email ?? "", next);
        return c.redirect("/account/code", 303);
      } catch (err) {
        return signInPage(c, next, (body.email ?? "").slice(0, 254), oops(err), 422);
      }
    }),
  );
  app.get(
    "/account/code",
    on((c) => {
      const w = waitingFor(c);
      return w
        ? codePage(c, w, undefined, c.req.query("again") !== undefined)
        : c.redirect("/account/sign-in", 303);
    }),
  );
  app.post(
    "/account/code/again",
    form(async (c) => {
      const w = waitingFor(c);
      if (!w) return c.redirect("/account/sign-in", 303);
      try {
        await ask(c, w.purpose, w.email, w.next);
        return c.redirect("/account/code?again", 303);
      } catch (err) {
        return codePage(c, w, oops(err));
      }
    }),
  );
  app.post(
    "/account/code/check",
    form((c, body) => {
      const w = waitingFor(c);
      if (!w) return c.redirect("/account/sign-in", 303);
      const code = body.code ?? "";
      const done = (to: string) => {
        deleteCookie(c, tryCookie, { path: "/account" });
        options.flush();
        return c.redirect(to, 303);
      };
      try {
        if (w.purpose === "confirm") {
          keepSession(c, members.confirmWithCode(tokenOf(c), w.handle, code, from(c)));
          return done(w.next);
        }
        if (w.purpose === "address") {
          members.changeAddress(tokenOf(c), w.handle, code, from(c));
          return done("/account?done=address");
        }
        const { session, member } = members.signInWithCode(w.handle, code, deviceOf(c), from(c));
        keepSession(c, session);
        // Offered while they're here anyway: it makes the next time quicker and safer. Not to someone
        // halfway through posting a comment, who came for that.
        return done(
          member.passkeys || w.next.startsWith("/account/comment?")
            ? w.next
            : `/account/passkey?welcome&next=${encodeURIComponent(w.next)}`,
        );
      } catch (err) {
        return codePage(c, w, oops(err));
      }
    }),
  );

  // The link in the same email. Opening it only shows a button, because mail programs open links to
  // check them, and using it ends the code too.
  const linkEnded = (c: Context) =>
    page(
      c,
      "Link expired",
      html`<section class="card"><h1>This link has stopped working</h1><p>Each one works once, for ${codeMinutes} minutes, and only the one in the newest email.</p><a class="button" href="/account/sign-in">Sign in again</a></section>`,
      { status: 410 },
    );
  app.get(
    "/account/link",
    on((c) => {
      const token = c.req.query("token") ?? "";
      const next = safeReturn(c.req.query("next"));
      const email = members.linkFor(token);
      if (!email) return sessionOf(c) ? c.redirect(next, 303) : linkEnded(c);
      return page(
        c,
        "Sign in",
        html`<section class="card"><h1>Sign in</h1>
        <p>You'll be signed in on this device as <span class="who">${email}</span>.</p>
        <form method="post" action="/account/link"><input type="hidden" name="token" value="${token}" /><input type="hidden" name="next" value="${next}" /><button class="main" autofocus>Sign in</button></form>
        <div class="links"><a href="/">That's not me</a></div></section>`,
      );
    }),
  );
  app.post(
    "/account/link",
    form((c, body) => {
      try {
        keepSession(c, members.signInWithLink(body.token ?? "", deviceOf(c)).session);
      } catch (err) {
        if (!isContentFlurryError(err)) throw err;
        return linkEnded(c);
      }
      deleteCookie(c, tryCookie, { path: "/account" });
      options.flush();
      return c.redirect(safeReturn(body.next), 303);
    }),
  );

  // ---------- passkeys ----------

  const passkeys = passkeyRequests({
    path: "/account/passkey",
    cookie: "cf_member_key",
    store: {
      passkeys: (owner) => members.passkeys(owner),
      passkeyForSignIn: (id) => members.passkeyForSignIn(id),
      recordFailedSignIn: (reason, ip) => broker.recordFailedSignIn(reason, ip),
    },
    now: () => Date.now(),
    originOf,
    site: options.siteName,
    who(c) {
      const s = sessionOf(c);
      return s && { id: s.member.id, name: s.member.email, fresh: s.fresh };
    },
    signIn(c, key, next) {
      try {
        keepSession(c, members.signInWithPasskey(key.credentialId, key.counter, deviceOf(c)));
      } catch (err) {
        if (!isContentFlurryError(err)) throw err;
        return { refused: `${err.message} ${err.fix}` };
      }
      options.flush();
      return safeReturn(next);
    },
    confirm(c, key, next) {
      keepSession(c, members.confirmWithPasskey(tokenOf(c), key.credentialId, key.counter));
      options.flush();
      return safeReturn(next);
    },
    add(c, key) {
      members.addPasskey(tokenOf(c), key);
      options.flush();
    },
    added(next) {
      const to = safeReturn(next);
      return to === "/account" ? "/account?done=passkey" : to;
    },
    unknown: "That passkey isn't for an account here. Sign in by email instead.",
  });
  app.post("/account/passkey/signin/options", form(passkeys.askToSignIn));
  app.post("/account/passkey/signin", form(passkeys.signIn));
  app.post("/account/passkey/confirm/options", form(passkeys.askToConfirm));
  app.post("/account/passkey/confirm", form(passkeys.confirm));
  app.post("/account/passkey/register/options", form(passkeys.askToAdd));
  app.post("/account/passkey/register", form(passkeys.add));

  app.get(
    "/account/passkey",
    mine((c, s) => {
      const next = safeReturn(c.req.query("next"));
      return page(
        c,
        "Set up a passkey",
        html`<section class="card" data-passkey-area>
        <h1>${s.member.passkeys ? "Add a passkey" : "Set up a passkey"}</h1>
        <p>Next time, sign in with your face, fingerprint or device PIN instead of an email. It's quicker, and nobody can trick you out of it.</p>
        <p class="soft">Your face or fingerprint stays on your device. We never see it.</p>
        <form data-passkey-register hidden>${hidden(s, next)}
          <label for="name">Name for this passkey</label>
          <input id="name" name="name" maxlength="100" value="${deviceOf(c) || "This device"}" />
          <button class="main">Create a passkey</button>
        </form>
        <p class="soft status" data-passkey-status role="status"></p>
        <div class="links"><a href="${next}">${c.req.query("welcome") === undefined ? "Cancel" : "Skip for now"}</a></div>
      </section>`,
        { passkey: true },
      );
    }, true),
  );

  // ---------- proving it's you ----------

  app.get(
    "/account/confirm",
    mine((c, s) => {
      const next = safeReturn(c.req.query("next"));
      if (s.fresh) return c.redirect(next, 303);
      return page(
        c,
        "Confirm it's you",
        html`<section class="card" data-passkey-area>
        <h1>Confirm it's you</h1>
        <p>This keeps your account safe if someone else gets to a device you're signed in on. We won't ask again for ${memberConfirmMinutes} minutes.</p>
        ${
          s.member.passkeys
            ? html`<button type="button" class="main" data-passkey-signin="confirm" data-csrf="${csrf(s)}" data-next="${next}" hidden>Use your passkey</button>
              <p class="soft status" data-passkey-status role="status"></p>`
            : ""
        }
        ${s.member.passkeys && s.member.byEmail ? html`<p class="or">or</p>` : ""}
        ${
          s.member.byEmail
            ? html`<form method="post" action="/account/confirm">${hidden(s, next)}<button class="${s.member.passkeys ? "" : "main"}">Email me a code</button></form>`
            : html`<p class="soft status">Lost your passkey? <a href="/account/sign-out">Sign out</a>, then sign in by email. The one you get tells you how to get help.</p>`
        }
        <div class="links"><a href="/account">Cancel</a></div>
      </section>`,
        { passkey: true },
      );
    }),
  );
  app.post(
    "/account/confirm",
    change(
      "/account",
      async (c, s, body) => {
        const next = safeReturn(body.next);
        try {
          await ask(c, "confirm", s.member.email, next);
          return c.redirect("/account/code", 303);
        } catch (err) {
          return page(
            c,
            "Confirm it's you",
            html`<section class="card"><h1>Confirm it's you</h1>${oops(err)}<div class="links"><a href="/account/confirm?next=${encodeURIComponent(next)}">Go back</a></div></section>`,
            { status: 422 },
          );
        }
      },
      false,
    ),
  );

  commentPages(app, {
    broker,
    secret,
    siteName: options.siteName,
    page,
    oops,
    on,
    form,
    change,
    hidden,
    mine,
    sessionOf,
    tokenOf,
    toSignIn,
    cookie,
    flush: options.flush,
  });

  // ---------- the account page ----------

  const day = (iso: string) => new Date(iso).toLocaleDateString("en", { dateStyle: "medium" });
  const messages: Record<string, string> = {
    address: "Your email address was changed. We told your old address.",
    passkey: "Your passkey was added.",
    renamed: "Your passkey has a new name.",
    removed: "The passkey was removed. If it's still on your device, you can delete it there too.",
    "email-off": "Signing in by email is off. Only your passkeys can sign in now.",
    "email-on": "Signing in by email is on again.",
    others: "You're signed out everywhere else.",
    help: "We stopped the request. Signing in by email stays off, and your passkeys still work.",
  };

  app.get(
    "/account",
    mine((c, s) => {
      const { member } = s;
      const done = messages[c.req.query("done") ?? ""];
      const devices = members.devices(tokenOf(c));
      return page(
        c,
        "Your account",
        html`<h1>Your account</h1>
      ${done ? html`<p class="done" role="status">${done}</p>` : ""}
      ${
        member.help
          ? html`<section class="card"><h2>Someone asked for help getting in</h2>
            <p>On ${day(member.help.askedAt)}, someone said they lost the passkey for this account. From ${day(member.help.readyAt)}, signing in by email can be turned back on for it.</p>
            <form method="post" action="/account/help/stop">${hidden(s)}<button class="danger">That wasn't me, stop it</button></form></section>`
          : ""
      }
      <section class="card"><div class="row">
        <div><h2>Email</h2><p class="who">${member.email}</p></div>
        <a class="button" href="/account/email">Change</a></div></section>
      <section class="card"><h2>Passkeys</h2>
        <p class="soft">Sign in with your face, fingerprint or device PIN. Add one on each device you use.</p>
        ${
          member.passkeys
            ? html`<ul>${members.passkeys(member).map(
                (
                  k,
                ) => html`<li><div class="row"><div><strong>${k.name}</strong><span class="soft">Added ${day(k.createdAt)}${k.lastUsedAt ? `, last used ${day(k.lastUsedAt)}` : ""}</span></div>
                  <a class="button danger" href="/account/passkey/remove?id=${encodeURIComponent(k.id)}" aria-label="Remove ${k.name}">Remove</a></div>
                  <details><summary>Rename</summary><form method="post" action="/account/passkey/rename">${hidden(s)}<input type="hidden" name="id" value="${k.id}" />
                    <div><label for="n-${k.id}">Name</label><input id="n-${k.id}" name="name" maxlength="100" required value="${k.name}" /></div><button>Save</button></form></details></li>`,
              )}</ul>`
            : ""
        }
        <a class="button" href="/account/passkey">Add a passkey</a></section>
      <section class="card"><div class="row">
        <div><h2>Sign in by email <span class="state">${member.byEmail ? "On" : "Off"}</span></h2>
          <p class="soft">${
            member.byEmail
              ? member.passkeys
                ? "An email with a code and a link can sign you in. Turn this off to make your account safer, so getting into your mailbox isn't enough to get in here."
                : "An email with a code and a link signs you in. Once you have a passkey, you can turn this off to make your account safer."
              : "Only your passkeys can sign in. If you lose them, you'll have to ask for help and wait."
          }</p></div>
        ${member.byEmail && !member.passkeys ? "" : html`<a class="button" href="/account/by-email">${member.byEmail ? "Turn off" : "Turn on"}</a>`}</div></section>
      <section class="card"><h2>Where you're signed in</h2>
        <ul>${devices.map((d) => html`<li><strong>${d.device || "A browser"}${d.current ? html` <span class="state">This one</span>` : ""}</strong><span class="soft">Signed in ${day(d.createdAt)}, last here ${day(d.lastSeenAt)}</span></li>`)}</ul>
        <div class="acts">
          ${devices.length > 1 ? html`<form method="post" action="/account/sign-out/others">${hidden(s)}<button>Sign out everywhere else</button></form>` : ""}
          <form method="post" action="/account/sign-out">${hidden(s)}<button>Sign out</button></form></div></section>
      ${
        talks()
          ? html`<section class="card"><div class="row"><div><h2>Your comments</h2><p class="soft">See what you wrote, change it or delete it, and choose whether we email you about answers.</p></div>
        <a class="button" href="/account/comments">Show</a></div></section>`
          : ""
      }
      <section class="card"><div class="row"><div><h2>Your data</h2><p class="soft">Everything we keep about you, in one file.</p></div>
        <a class="button" href="/account/data">Download</a></div></section>
      <section class="card"><div class="row"><div><h2>Delete your account</h2><p class="soft">Removes your email address, passkeys and sign-ins${talks() ? ", and every comment you wrote" : ""}.</p></div>
        <a class="button danger" href="/account/delete">Delete</a></div></section>`,
        { wide: true },
      );
    }),
  );

  const step = (c: Context, title: string, body: Html, error?: Html) =>
    page(
      c,
      title,
      html`<section class="card"><h1>${title}</h1>${error ?? ""}${body}<div class="links"><a href="/account">Cancel</a></div></section>`,
      { status: error ? 422 : 200 },
    );

  const emailPage = (c: Context, s: MemberSession, value = "", error?: Html) =>
    step(
      c,
      "Change your email address",
      html`<p>It's <span class="who">${s.member.email}</span> now. We'll send a code to the new address to check that it's yours, and tell the old one.</p>
      <form method="post" action="/account/email">${hidden(s)}<label for="email">New email address</label>
        <input id="email" name="email" type="email" required maxlength="254" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" value="${value}" autofocus />
        <button class="main">Send the code</button></form>`,
      error,
    );
  app.get(
    "/account/email",
    mine((c, s) => emailPage(c, s), true),
  );
  app.post(
    "/account/email",
    change("/account/email", async (c, s, body) => {
      try {
        await ask(c, "address", body.email ?? "", "/account");
        return c.redirect("/account/code", 303);
      } catch (err) {
        return emailPage(c, s, (body.email ?? "").slice(0, 254), oops(err));
      }
    }),
  );

  app.post(
    "/account/passkey/rename",
    change(
      "/account",
      (c, _, body) => {
        members.renamePasskey(tokenOf(c), body.id ?? "", body.name ?? "");
        return c.redirect("/account?done=renamed", 303);
      },
      false,
    ),
  );
  const removePage = (c: Context, s: MemberSession, id: string, error?: Html) => {
    const key = members.passkeys(s.member).find((k) => k.id === id);
    if (!key) return c.redirect("/account", 303);
    return step(
      c,
      "Remove this passkey?",
      html`<p>“${key.name}” won't be able to sign in any more. ${s.member.byEmail ? "You can still sign in by email." : ""}</p>
      <form method="post" action="/account/passkey/remove">${hidden(s)}<input type="hidden" name="id" value="${id}" /><button class="main danger">Remove it</button></form>`,
      error,
    );
  };
  app.get(
    "/account/passkey/remove",
    mine((c, s) => removePage(c, s, c.req.query("id") ?? ""), true),
  );
  app.post(
    "/account/passkey/remove",
    change("/account", (c, s, body) => {
      try {
        members.removePasskey(tokenOf(c), body.id ?? "");
        options.flush();
        return c.redirect("/account?done=removed", 303);
      } catch (err) {
        return removePage(c, s, body.id ?? "", oops(err));
      }
    }),
  );

  const byEmailPage = (c: Context, s: MemberSession, error?: Html) =>
    s.member.byEmail
      ? step(
          c,
          "Turn off signing in by email?",
          html`<p>You'll sign in with a passkey only. Someone who gets into your email won't be able to get in here.</p>
          <p>If you lose every passkey, you'll have to ask for help, and it takes at least ${daysText(members.settings()?.waitDays ?? 0)} to get back in. ${s.member.passkeys < 2 ? html`You have one passkey, so think about <a href="/account/passkey">adding a second</a> first, such as on another device.` : ""}</p>
          <form method="post" action="/account/by-email">${hidden(s)}<input type="hidden" name="by-email" value="off" /><button class="main">Turn it off</button></form>`,
          error,
        )
      : step(
          c,
          "Turn signing in by email back on?",
          html`<p>An email to <span class="who">${s.member.email}</span> will be able to sign you in again, as well as your passkeys.</p>
          <form method="post" action="/account/by-email">${hidden(s)}<input type="hidden" name="by-email" value="on" /><button class="main">Turn it on</button></form>`,
          error,
        );
  app.get(
    "/account/by-email",
    mine((c, s) => byEmailPage(c, s), true),
  );
  app.post(
    "/account/by-email",
    change("/account/by-email", (c, s, body) => {
      const wanted = body["by-email"] === "on";
      try {
        members.setByEmail(tokenOf(c), wanted);
        options.flush();
        return c.redirect(`/account?done=email-${wanted ? "on" : "off"}`, 303);
      } catch (err) {
        return byEmailPage(c, s, oops(err));
      }
    }),
  );

  app.get(
    "/account/data",
    mine(
      (c, s) =>
        step(
          c,
          "Download your data",
          html`<p>You get a file with your email address, the names of your passkeys, where you're signed in, and what happened to your account.</p>
      <form method="post" action="/account/data">${hidden(s)}<button class="main">Download</button></form>`,
        ),
      true,
    ),
  );
  app.post(
    "/account/data",
    change("/account/data", (c) =>
      c.body(`${JSON.stringify(members.exportOwn(tokenOf(c)), null, 2)}\n`, 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="my-account.json"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      }),
    ),
  );

  app.get(
    "/account/delete",
    mine(
      (c, s) =>
        step(
          c,
          "Delete your account?",
          html`<p>This removes your email address, passkeys${talks() ? ", sign-ins and every comment you wrote" : " and sign-ins"} from ${options.siteName()}, right away. It can't be undone.</p>
      <p class="soft">Backups made before today can still hold them until those backups are deleted.</p>
      <form method="post" action="/account/delete">${hidden(s)}<button class="main danger">Delete my account</button></form>`,
        ),
      true,
    ),
  );
  app.post(
    "/account/delete",
    change("/account/delete", (c) => {
      members.deleteOwn(tokenOf(c));
      options.flush();
      deleteCookie(c, memberCookie, { path: "/" });
      return page(
        c,
        "Account deleted",
        html`<section class="card" role="status"><h1>Your account is deleted</h1><p>We sent you one last email to confirm it.</p><a class="button" href="/">Go to the home page</a></section>`,
      );
    }),
  );

  // ---------- signing out ----------

  app.get(
    "/account/sign-out",
    mine((c, s) =>
      step(
        c,
        "Sign out?",
        html`<form method="post" action="/account/sign-out">${hidden(s)}<button class="main">Sign out</button></form>`,
      ),
    ),
  );
  app.post(
    "/account/sign-out",
    change(
      "/account",
      (c) => {
        members.signOut(tokenOf(c));
        deleteCookie(c, memberCookie, { path: "/" });
        return c.redirect("/", 303);
      },
      false,
    ),
  );
  app.post(
    "/account/sign-out/others",
    change(
      "/account",
      (c) => {
        members.signOutOthers(tokenOf(c));
        return c.redirect("/account?done=others", 303);
      },
      false,
    ),
  );

  // ---------- a lost passkey ----------

  app.post(
    "/account/help/stop",
    change(
      "/account",
      (c) => {
        members.cancelHelp(tokenOf(c));
        options.flush();
        return c.redirect("/account?done=help", 303);
      },
      false,
    ),
  );
  // Opening the link does nothing by itself: mail programs open links to check them.
  const helpFor = (id: string, token: string) =>
    Boolean(id) && checkToken(secret, helpPurpose, id, token);
  const expired = (c: Context) =>
    page(
      c,
      "Link expired",
      html`<section class="card"><h1>This link has expired</h1><p>Sign in by email again, and you'll get a new one with a new link.</p><a class="button" href="/account/sign-in">Go to sign in</a></section>`,
      { status: 410 },
    );
  app.get(
    "/account/help",
    on((c) => {
      const id = c.req.query("m") ?? "";
      const token = c.req.query("t") ?? "";
      if (!helpFor(id, token)) return expired(c);
      return page(
        c,
        "Lost your passkey?",
        html`<section class="card"><h1>Lost your passkey?</h1>
        <p>Passkeys are often saved to your Apple, Google or Microsoft account, so try another device you're signed in on first.</p>
        <p>If it's really gone, ask us for help. Because it could be someone else asking, we wait ${daysText(members.settings()?.waitDays ?? 0)} and check that it's you. Then we turn signing in by email back on and tell you.</p>
        <form method="post" action="/account/help"><input type="hidden" name="m" value="${id}" /><input type="hidden" name="t" value="${token}" /><button class="main">Ask for help</button></form>
        <div class="links"><a href="/account/sign-in">I found it, sign in</a></div></section>`,
      );
    }),
  );
  app.post(
    "/account/help",
    form((c, body) => {
      const id = body.m ?? "";
      if (!helpFor(id, body.t ?? "")) return expired(c);
      try {
        const help = members.askForHelp(id);
        options.flush();
        return page(
          c,
          "We got your request",
          html`<section class="card" role="status"><h1>We got your request</h1>
          <p>We'll look at it from ${day(help?.readyAt ?? "")}, and email you either way. We may ask you something first, so keep an eye on your mailbox.</p>
          <p class="soft">If you find your passkey before then, just sign in with it. That stops the request.</p>
          <a class="button" href="/">Go to the home page</a></section>`,
        );
      } catch (err) {
        return page(
          c,
          "Lost your passkey?",
          html`<section class="card"><h1>Lost your passkey?</h1>${oops(err)}<a class="button" href="/account/sign-in">Go to sign in</a></section>`,
          { status: 409 },
        );
      }
    }),
  );
}
