import { codeMinutes } from "@contentflurry/authentication";
import { isContentFlurryError } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { setCookie } from "hono/cookie";
import { html } from "hono/html";
import { stoppedHelp } from "../../admin-passkeys.ts";
import { deviceOf } from "../../device.ts";
import type { Html } from "../../html.ts";
import { sessionCookie } from "../../login-link.ts";
import { from, sameSite } from "../../session.ts";
import type { Admin } from "../../tools.ts";

export interface Asked {
  email: string;
  /** Only whoever holds this can use the code, so it stays in the page that asked. */
  handle: string;
}

export const textOf = (body: Record<string, unknown>, name: string) =>
  typeof body[name] === "string" ? (body[name] as string) : "";

export const warning = (err: unknown, code: string) => {
  if (!isContentFlurryError(err) || !err.code.startsWith(code)) throw err;
  return html`<p class="warning" role="alert">${err.message} ${err.fix}</p>`;
};

/** The page for typing in the code from an email. */
export const codeForm = (
  action: string,
  asked: Asked,
  about: Html,
  error: Html | string = "",
  check: Html | string = "",
) =>
  html`<section class="card narrow"><h1>Enter your code</h1>
    ${about}${error}
    <form method="post" action="${action}">${check}
      <input type="hidden" name="email" value="${asked.email}" /><input type="hidden" name="handle" value="${asked.handle}" />
      <label>Code <input name="code" required autocomplete="one-time-code" inputmode="numeric" maxlength="20" spellcheck="false" ${error ? html`aria-invalid="true"` : ""} autofocus /></label>
      <p class="muted">8 digits. It works once, for ${codeMinutes} minutes.</p>
      <div class="actions"><button class="primary">Continue</button><a class="button quiet" href="/admin/account">Cancel</a></div>
    </form></section>`;

const emailForm = (error: Html | string = "", typed = "") =>
  html`<form method="post" action="/admin/sign-in/email">${error}
    <label>Email <input name="email" type="email" required maxlength="254" autocomplete="email" value="${typed}" ${error ? html`aria-invalid="true"` : ""} /></label>
    <p><button>Sign in by email</button></p></form>`;

export const isOn = ({ options, broker }: Pick<Admin, "options" | "broker">) =>
  Boolean(options.sendMail) && broker.emailSignIn.isOn();

/** Shown under the passkey button, when the site lets people sign in by email. */
export const emailSignInForm = (admin: Admin) => (isOn(admin) ? emailForm() : "");

/** Signing in with a code or a link from an email, for someone who isn't signed in yet. */
export function emailSignInRoutes(app: Hono, admin: Admin): void {
  const { broker, options, page, cookieOpts } = admin;
  // Emails name and link to the site's own address. The request's could be a stranger's choice.
  const home = options.publicUrl ? new URL(options.publicUrl) : null;

  const show = (c: Context, body: Html, status = 200) =>
    page(c, { title: "Sign in", heading: false, status, menu: false, body });

  /** For pages that only work while this is on, and forms only this site may send. */
  const route =
    (handler: (c: Context, body: Record<string, unknown>) => Promise<Response>) =>
    async (c: Context) => {
      if (!isOn(admin)) return c.notFound();
      if (c.req.method === "GET") return handler(c, {});
      if (!sameSite(c)) return linkEnded(c);
      return handler(c, await c.req.parseBody());
    };

  const linkEnded = (c: Context) =>
    show(
      c,
      html`<section class="card narrow"><h1>This link has stopped working</h1>
        <p>Each one works once, for ${codeMinutes} minutes, and only the one in the newest email.</p>
        <p><a class="button primary" href="/admin">Sign in again</a></p></section>`,
      410,
    );

  /** Start their session, or say why not. */
  const enter = (
    c: Context,
    start: () => string,
    failed: (err: unknown) => Response | Promise<Response>,
  ) => {
    try {
      setCookie(c, sessionCookie, start(), cookieOpts);
      return c.redirect("/admin", 303);
    } catch (err) {
      if (!isContentFlurryError(err, "CF-AUTH012")) return failed(err);
      broker.sessions.failed(
        "Someone whose access is paused or has ended tried to sign in",
        from(c),
      );
      return show(
        c,
        html`<section class="card narrow"><h1>You can't sign in right now</h1><p>${stoppedHelp}</p></section>`,
        403,
      );
    }
  };

  // The same answer whoever asks, and without waiting for the email, so neither the words nor the
  // time it takes tell a stranger who runs this site.
  const sent = (email: string) =>
    html`<p>If ${email} can sign in here, an email is on its way.
      Type in the code from it${home ? ", or press the button in it" : ""}. Nothing there? Look in your spam folder, or ask the site
      owner for a sign-in link.</p>`;

  app.post(
    "/admin/sign-in/email",
    route(async (c, body) => {
      const email = textOf(body, "email").trim();
      try {
        const { handle, mail } = broker.emailSignIn.ask(email, from(c));
        if (mail)
          void options.sendMail?.({
            to: mail.to,
            subject: `Sign in to ${home?.host ?? "your site"}`,
            paragraphs: [
              `Your sign-in code is ${mail.code}`,
              `${home ? "Type it in where you asked for it, or use the button below, on any device. Both work" : "Type it in where you asked for it. It works"} for ${codeMinutes} minutes, and only once. Never share this email.`,
              "If you didn't ask for this, you can ignore it. Nobody can sign in without it.",
            ],
            ...(home
              ? {
                  link: {
                    label: "Sign in",
                    url: `${home.origin}/admin/sign-in/link?token=${mail.link}`,
                  },
                }
              : {}),
          });
        return show(c, codeForm("/admin/sign-in/code", { email, handle }, sent(email)));
      } catch (err) {
        return show(
          c,
          html`<section class="card narrow"><h1>Sign in to your site</h1>${emailForm(warning(err, "CF-M"), email)}</section>`,
          422,
        );
      }
    }),
  );

  app.post(
    "/admin/sign-in/code",
    route(async (c, body) => {
      const asked = { email: textOf(body, "email"), handle: textOf(body, "handle") };
      return enter(
        c,
        () => broker.emailSignIn.withCode(asked.handle, textOf(body, "code"), deviceOf(c), from(c)),
        (err) =>
          show(
            c,
            codeForm("/admin/sign-in/code", asked, sent(asked.email), warning(err, "CF-MEM")),
            422,
          ),
      );
    }),
  );

  // Opening the link uses nothing up, because mail programs open links to check them.
  app.get(
    "/admin/sign-in/link",
    route(async (c) => {
      const token = c.req.query("token") ?? "";
      const email = broker.emailSignIn.read(token);
      if (!email) return linkEnded(c);
      return show(
        c,
        html`<section class="card narrow"><h1>Sign in</h1>
          <p>You'll be signed in on this device as ${email}.</p>
          <form method="post" action="/admin/sign-in/link"><input type="hidden" name="token" value="${token}" />
            <button class="primary" autofocus>Sign in</button></form></section>`,
      );
    }),
  );
  app.post(
    "/admin/sign-in/link",
    route(async (c, body) =>
      enter(
        c,
        () => broker.emailSignIn.withLink(textOf(body, "token"), deviceOf(c), from(c)),
        (err) => {
          warning(err, "CF-MEM");
          return linkEnded(c);
        },
      ),
    ),
  );
}
