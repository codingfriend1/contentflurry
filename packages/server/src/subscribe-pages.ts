import {
  type Broker,
  Counter,
  checkToken,
  isContentFlurryError,
  problemFor,
  type SubscriberMail,
  sign,
  signedToken,
  unconfirmedDays,
  verify,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { sendProblem } from "./errors.ts";
import type { Letter } from "./mail.ts";
import { fromHere, type Html, plainPage, plainStyles } from "./plain-page.ts";
import { visitorOf } from "./visitors.ts";

const confirmPurpose = "subscriber-confirm";
const stopPayload = (id: string) => `subscriber-stop:${id}`;

const confirmLink = (secret: string, siteUrl: string, id: string) =>
  `${siteUrl}/subscribe/confirm?${new URLSearchParams({
    s: id,
    t: signedToken(secret, confirmPurpose, id, Date.now() + unconfirmedDays * 86_400_000),
  })}`;

/** It works for as long as they're on the list, so an old email can still stop new ones. */
const stopLink = (secret: string, siteUrl: string, id: string) =>
  `${siteUrl}/subscribe/stop?${new URLSearchParams({ s: id, t: sign(secret, stopPayload(id)) })}`;

/** The wording of every email to a subscriber. `page` is what it's about, or null to confirm. */
export function subscriberLetter(
  mail: SubscriberMail,
  page: { title: string; url: string; description: string } | null,
  site: { name: string; url: string; secret: string; footer: string },
): Letter {
  const { name, url, secret, footer } = site;
  if (!page)
    return {
      to: mail.to,
      subject: `Confirm your subscription to ${name}`,
      paragraphs: [
        `Someone asked for new posts from ${name} to be sent to this address. If that was you, press the button.`,
        `If it wasn't, ignore this email. You won't get another, and your address is deleted after ${unconfirmedDays} days.`,
      ],
      link: { label: "Yes, email me", url: confirmLink(secret, url, mail.subscriberId) },
    };
  return {
    to: mail.to,
    subject: page.title,
    paragraphs: [page.title, page.description].filter(Boolean),
    link: {
      // Says only that it came from an email, for an owner who counts readers (D-176).
      url: `${url}${page.url}?utm_medium=email&utm_source=subscribers`,
      label: "Read it",
    },
    after: [
      `You get this because you asked ${name} for new posts by email.`,
      ...(footer ? [footer] : []),
    ],
    stop: { label: "Stop these emails", url: stopLink(secret, url, mail.subscriberId) },
  };
}

/** The form on the site's pages. Themes style it with the same names as the newsletter plugin's. */
export function subscribeForm(broker: Broker): string {
  const s = broker.subscribers.settings();
  if (!s || !broker.subscribers.isOn()) return "";
  return String(html`<section class="cf-newsletter" aria-label="Subscribe"><div class="cf-newsletter-inner">
    <h2>${s.heading}</h2>${s.intro ? html`<p>${s.intro}</p>` : ""}
    <form action="/subscribe" method="post">${fields("cf-subscribe-email", "cf-visually-hidden")}<button type="submit">Subscribe</button></form>
    <p><small>We only keep your address to send you these emails. Every one has a link to stop them.</small></p></div></section>`);
}

const fields = (id: string, hidden: string, email = "", wrong = false) =>
  html`<label for="${id}" class="${hidden}">Email address</label><input id="${id}" type="email" name="email" placeholder="${hidden ? "Email address" : ""}" autocomplete="email" required maxlength="254" value="${email}" ${wrong ? html`aria-invalid="true"` : ""} /><input type="text" name="website" class="cf-hp" tabindex="-1" autocomplete="off" aria-hidden="true" />`;

/**
 * Subscribing (D-183): the form, confirming, and stopping. Everything works without scripts. Opening a
 * link in an email changes nothing, because mail scanners open every one: the page it leads to has
 * the button that does.
 */
export function subscribePages(
  app: Hono,
  options: {
    broker: Broker;
    secret: string;
    siteName: () => string;
    css: () => string;
    /** Send what waits without holding up the page. */
    flush: () => void;
    /** Whether the site has a page of its own at this address. It then goes first. */
    hasPage: (path: string) => boolean;
  },
): void {
  const { secret } = options;
  const { subscribers } = options.broker;
  // Each sign-up sends an email to whoever was typed in, so there's a limit for each visitor and for all.
  const asked = new Counter(5, 3_600_000);
  const askedByAll = new Counter(200, 3_600_000);

  const page = (c: Context, title: string, body: Html, status?: number) =>
    plainPage(c, {
      siteName: options.siteName(),
      title,
      body: html`<section class="card" ${status ? "" : html`role="status"`}><h1>${title}</h1>${body}</section>`,
      css: "/subscribe/style.css",
      status,
    });
  const form = (c: Context, error = "", email = "") => {
    const s = subscribers.settings();
    return page(
      c,
      s?.heading ?? "Subscribe",
      html`${error ? html`<p class="error" role="alert">${error}</p>` : s?.intro ? html`<p>${s.intro}</p>` : ""}
        <form method="post" action="/subscribe">${fields("email", "", email, Boolean(error))}<button class="main">Subscribe</button></form>
        <p class="soft status">We only keep your address to send you these emails. Every one has a link to stop them.</p>`,
      error ? 422 : 200,
    );
  };

  app.get("/subscribe/style.css", (c) => plainStyles(c, options.css()));
  app.get("/subscribe", (c, next) =>
    subscribers.isOn() && !options.hasPage("/subscribe") ? form(c) : next(),
  );
  app.post("/subscribe", async (c, next) => {
    if (!subscribers.isOn()) return next();
    if (!fromHere(c))
      return sendProblem(c, problemFor(403, "This form must be sent from the site itself."));
    const body = await c.req.parseBody();
    const email = typeof body.email === "string" ? body.email.slice(0, 300) : "";
    const visitor = visitorOf(c);
    if (asked.full(visitor) || askedByAll.full("all")) return sendProblem(c, problemFor(429));
    // Left empty by people; bots fill every field.
    if (!body.website)
      try {
        subscribers.ask(email);
        asked.add(visitor);
        askedByAll.add("all");
        options.flush();
      } catch (err) {
        if (!isContentFlurryError(err, "CF-SUB001")) throw err;
        const said = err.message.replace(/^That can't be done: /, "");
        return form(c, `${said[0]?.toUpperCase()}${said.slice(1)}.`, email.slice(0, 254));
      }
    return page(
      c,
      "Check your email",
      html`<p>We sent an email to <span class="who">${email.trim()}</span>. Press the button in it, and you're on the list.</p>
        <p class="soft">Nothing there? Look in your spam folder. If you're on the list already, there's no new email and nothing to do.</p>
        <a class="button" href="/">Back to the site</a>`,
    );
  });

  const askedFor = (c: Context) => {
    const id = c.req.query("s") ?? "";
    return id && checkToken(secret, confirmPurpose, id, c.req.query("t") ?? "") ? id : null;
  };
  const tooOld = (c: Context) =>
    page(
      c,
      "This link doesn't work any more",
      html`<p>It works for ${unconfirmedDays} days, and only until you stop the emails. You can sign up again.</p><a class="button main" href="/subscribe">Subscribe</a>`,
      410,
    );
  const welcome = (c: Context) =>
    page(
      c,
      "You're on the list",
      html`<p>You'll get an email when ${options.siteName()} publishes something new. Every one has a link to stop them.</p><a class="button" href="/">Back to the site</a>`,
    );
  app.get("/subscribe/confirm", (c) => {
    const id = askedFor(c);
    const standing = id && subscribers.standing(id);
    if (!standing) return tooOld(c);
    if (standing === "confirmed") return welcome(c);
    return page(
      c,
      "One more step",
      html`<p>Do you want an email when ${options.siteName()} publishes something new?</p><form method="post"><button class="main">Yes, email me</button></form>`,
      200,
    );
  });
  app.post("/subscribe/confirm", (c) => {
    const id = askedFor(c);
    return id && subscribers.confirm(id) ? welcome(c) : tooOld(c);
  });

  // These work while subscribers are off too: whoever has an old email can always be forgotten.
  const stopFor = (c: Context) => {
    const id = c.req.query("s") ?? "";
    return id && verify(secret, stopPayload(id), c.req.query("t") ?? "") ? id : null;
  };
  const badLink = (c: Context) =>
    page(
      c,
      "This link isn't complete",
      html`<p>Open it again from the email, or copy all of it.</p>`,
      400,
    );
  const gone = (c: Context) =>
    page(
      c,
      "You won't get these emails any more",
      html`<p>Your address is deleted from ${options.siteName()}. An email that was already on its way can still arrive.</p>`,
    );
  app.get("/subscribe/stop", (c) => {
    const id = stopFor(c);
    if (!id) return badLink(c);
    if (!subscribers.standing(id)) return gone(c);
    return page(
      c,
      "Stop these emails?",
      html`<p>${options.siteName()} won't email you about new posts, and your address is deleted.</p><form method="post"><button class="main">Stop them</button></form>`,
      200,
    );
  });
  // The link is the proof here, and not where the request comes from: a mail app sends it by itself.
  app.post("/subscribe/stop", (c) => {
    const id = stopFor(c);
    if (!id) return badLink(c);
    subscribers.stop(id);
    return gone(c);
  });
}
