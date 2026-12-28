import type { Broker } from "@contentflurry/core";
import { sign, verify } from "@contentflurry/security";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { type Html, plainPage } from "./plain-page.ts";

const payload = (plugin: string, person: string) => `plugin-mail-stop:${plugin}:${person}`;

/** Where someone stops a plugin's emails to everyone. It names them by id, since addresses end up in logs. */
export const stopMailLink = (secret: string, siteUrl: string, plugin: string, person: string) =>
  `${siteUrl}/account/emails/stop?${new URLSearchParams({
    p: plugin,
    m: person,
    t: sign(secret, payload(plugin, person)),
  })}`;

/**
 * Stopping a plugin's emails to members or to people of its own kind (D-221). It works without signing
 * in. Opening the link changes nothing, because mail scanners open every one.
 */
export function stopMailPages(options: {
  broker: Broker;
  secret: string;
  siteName: () => string;
}): Hono {
  const app = new Hono();
  const { users } = options.broker;
  const page = (c: Context, title: string, body: Html, status = 200) =>
    plainPage(c, {
      siteName: options.siteName(),
      title,
      body: html`<section class="card"><h1>${title}</h1>${body}</section>`,
      css: "/subscribe/style.css",
      status,
    });
  const asked = (c: Context) => {
    const [plugin, person, token] = ["p", "m", "t"].map((name) => c.req.query(name) ?? "");
    return plugin && person && token && verify(options.secret, payload(plugin, person), token)
      ? { plugin, person }
      : null;
  };
  const badLink = (c: Context) =>
    page(
      c,
      "This link isn't complete",
      html`<p>Open it again from the email, or copy all of it.</p>`,
      400,
    );
  const form = (label: string, on = "") =>
    html`<form method="post"><input type="hidden" name="on" value="${on}" /><button class="main">${label}</button></form>`;

  app.get("/account/emails/stop", (c) =>
    asked(c)
      ? page(
          c,
          "Stop these emails?",
          html`<p>${options.siteName()} won't send you emails like that one any more. You still get emails about what you do yourself, such as a receipt or a code to sign in.</p>${form("Stop them")}`,
        )
      : badLink(c),
  );
  // The link is the proof here, and not where the request comes from: a mail app sends it by itself.
  app.post("/account/emails/stop", async (c) => {
    const who = asked(c);
    if (!who) return badLink(c);
    const on = (await c.req.parseBody()).on === "1";
    users.hearFrom(who.plugin, who.person, on);
    return on
      ? page(c, "You get these emails again", html`<p>Every one has a link to stop them.</p>`)
      : page(
          c,
          "You won't get these emails any more",
          html`<p>One that was already on its way can still arrive. Pressed it by mistake?</p>${form("Send them again", "1")}`,
        );
  });
  return app;
}
