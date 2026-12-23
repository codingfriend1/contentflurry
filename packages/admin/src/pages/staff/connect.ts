import { Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";
import { formData } from "../../session.ts";

/**
 * At /admin/connect: an AI app such as Claude on the web asks to work on the site for whoever is
 * signed in (D-252). They allow it with a passkey, and the app works as Claude, for them.
 */
export const connect = new Hono<AdminEnv>();

connect.get("/", (c) => {
  const { broker, page, hidden } = c.var;
  const id = c.req.query("ask") ?? "";
  const asked = broker.connections.asked(id);
  if (!asked)
    return page(c, {
      title: "Connect an app",
      heading: false,
      status: 410,
      body: html`<section class="card narrow"><h1>This was asked too long ago</h1>
        <p>Connect again from the app. It has ten minutes to be let in.</p></section>`,
    });
  const host = new URL(asked.redirectUri).host;
  return page(c, {
    title: "Connect an app",
    heading: false,
    body: html`<section class="card narrow">
      <h1>Let ${asked.client.name} work on this site for you?</h1>
      <p>It will be sent back to <strong>${host}</strong>. Only allow it if you just asked for this there.</p>
      <p>It works as Claude, for you: it can do what <a href="/admin/claude">Claude's roles</a> open and you can do too, and nothing more.
        You can end it any time on <a href="/admin/account">Your account</a>.</p>
      <form method="post" action="/admin/connect">
        ${hidden(c)}
        <input type="hidden" name="ask" value="${id}" />
        <p class="actions"><button class="primary" name="allow" value="yes">Allow</button> <button name="allow" value="no">Don't allow</button></p>
      </form>
    </section>`,
  });
});

connect.post("/", (c) => {
  const { broker, me, fail, options } = c.var;
  const body = formData(c);
  const issuer = options.publicUrl ?? new URL(c.req.url).origin;
  let back: string;
  try {
    back = broker.connections.answer(me, String(body.ask ?? ""), body.allow === "yes", issuer);
  } catch (err) {
    return fail(c, err);
  }
  // Not a redirect: the admin's pages only send forms to the site itself, and a browser holds a
  // redirect after a form to that too.
  return c.html(
    html`<!doctype html><meta charset="utf-8"><title>Going back</title><p><a href="${back}">Go back to the app</a></p>`,
    200,
    { Refresh: `0; url=${back}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  );
});
