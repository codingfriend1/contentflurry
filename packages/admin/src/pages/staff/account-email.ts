import { codeMinutes } from "@contentflurry/authentication";
import { isContentFlurryError } from "@contentflurry/core";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";
import type { Html } from "../../html.ts";
import { formData, from } from "../../session.ts";
import { type Asked, codeForm, isOn, textOf, warning } from "./email-sign-in.ts";

/** Someone's own address to sign in with, on their account page. */
export const emailSignInCard = (c: Context<AdminEnv>, typed = "", error: Html | string = "") => {
  if (!isOn(c.var)) return html``;
  const { broker, me, hidden, button } = c.var;
  const now = broker.emailSignIn.address(me);
  return html`<section class="card" id="email"><h2>Sign in by email</h2>
    <p class="muted">For when you don't have your passkey with you. We email you a code and a link.
      Your passkey is still asked for before anything sensitive, so keep one.</p>
    ${now ? html`<p>You can sign in with <strong>${now}</strong>.</p>` : ""}${error}
    <form method="post" action="/admin/account/email" class="hook-form">${hidden(c)}
      <label>${now ? "Change it to" : "Your email address"} <input name="email" type="email" required maxlength="254" autocomplete="email" value="${typed}" ${error ? html`aria-invalid="true"` : ""} /></label>
      <p class="muted">Only used for this. It's deleted when you stop.</p>
      <div class="actions"><button class="primary">Email me a code</button></div></form>
    ${now ? button(c, "/admin/account/email/stop", "Stop signing in by email", "danger", "Stop signing in by email? Your address is deleted.") : ""}</section>`;
};

/** Adding, checking and removing an address to sign in with, at /admin/account/email. */
export const accountEmail = new Hono<AdminEnv>();

const enterCode = (c: Context<AdminEnv>, asked: Asked, error: Html | string = "") => {
  const { page, hidden } = c.var;
  return page(c, {
    title: "Enter your code",
    heading: false,
    status: error ? 422 : 200,
    body: codeForm(
      "/admin/account/email/check",
      asked,
      html`<p>We sent an email to ${asked.email}.</p>`,
      error,
      hidden(c),
    ),
  });
};

accountEmail.post("/", async (c) => {
  const { broker, me, options, page, fail, siteName } = c.var;
  if (!options.sendMail) return c.notFound();
  const email = textOf(formData(c), "email").trim();
  const again = (error: Html) =>
    page(c, {
      title: "Your account",
      status: 422,
      body: emailSignInCard(c, email, error),
    });
  try {
    const { handle, mail } = broker.emailSignIn.askToAdd(me, email, from(c));
    const problem = await options.sendMail({
      to: mail.to,
      subject: `Your code for ${siteName(c)}`,
      paragraphs: [
        `Your code is ${mail.code}`,
        `Type it in to sign in to ${siteName(c)} with this address from now on. It works for ${codeMinutes} minutes, and only once.`,
        "If you didn't ask for this, you can ignore it.",
      ],
    });
    if (problem)
      return again(
        html`<p class="warning" role="alert"><strong>The email didn't go out.</strong> ${problem}.</p>`,
      );
    return enterCode(c, { email, handle });
  } catch (err) {
    const aboutIt =
      isContentFlurryError(err, "CF-MAIL004") || isContentFlurryError(err, "CF-MEM003");
    return aboutIt ? again(warning(err, "CF-M")) : fail(c, err);
  }
});

accountEmail.post("/check", (c) => {
  const { broker, me, fail } = c.var;
  const body = formData(c);
  const asked = { email: textOf(body, "email"), handle: textOf(body, "handle") };
  try {
    broker.emailSignIn.add(me, asked.handle, textOf(body, "code"), from(c));
    return c.redirect("/admin/account?done=email#email", 303);
  } catch (err) {
    if (!isContentFlurryError(err) || !err.code.startsWith("CF-MEM")) return fail(c, err);
    return enterCode(c, asked, warning(err, "CF-MEM"));
  }
});

accountEmail.post("/stop", (c) => {
  const { broker, me } = c.var;
  broker.emailSignIn.remove(me);
  return c.redirect("/admin/account#email", 303);
});
