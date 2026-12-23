import { Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";

/** At /admin/approvals: changes Claude asked for, which the person approves with a passkey (D-250). */
export const approvals = new Hono<AdminEnv>();

const secretLabels: Record<string, string> = { secretKey: "Secret key" };

approvals.get("/", (c) => {
  const { broker, me, page, hidden, csrf } = c.var;
  const waiting = broker.approvals.find(me);
  const hasPasskey = broker.passkeys.find(me).length > 0;
  return page(c, {
    title: "Approvals",
    heading: "Changes Claude asked for",
    script: "passkey",
    body: html`${c.req.query("done") === "approved" ? html`<p class="notice" role="status">Done. The change is made.</p>` : ""}
      <p>Claude can ask for one change at a time, such as adding a webhook. Read what it will do, then approve it with your passkey. Each one is made once, and ends after an hour.</p>
      ${hasPasskey ? "" : html`<p class="warning">You need a passkey to approve these. <a href="/admin/account">Add one</a>.</p>`}
      ${
        waiting.length
          ? waiting.map(
              (one) => html`<section class="card" data-passkey-area>
                <h2>${one.by} asks to:</h2>
                ${one.says.map((line) => html`<p>${line}</p>`)}
                <form method="post" action="/admin/approvals/${encodeURIComponent(one.id)}/refuse">
                  ${hidden(c)}
                  ${one.secrets.map(
                    (name) => html`<p><label>${secretLabels[name] ?? name}
                      <input type="password" name="secret_${name}" autocomplete="off" required /></label></p>`,
                  )}
                  <p class="actions">
                    <button type="button" class="primary" data-passkey-signin="approve" data-about="${one.fingerprint}" data-csrf="${csrf(c)}" hidden>Approve with a passkey</button>
                    <button>Say no</button>
                  </p>
                </form>
                <p class="muted" data-passkey-status role="status"></p>
              </section>`,
            )
          : html`<p class="muted">Nothing is waiting.</p>`
      }`,
  });
});

approvals.post("/:id/refuse", (c) => {
  const { broker, me } = c.var;
  broker.approvals.refuse(me, c.req.param("id"));
  return c.redirect("/admin/approvals");
});
