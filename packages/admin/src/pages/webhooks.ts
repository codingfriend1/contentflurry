import {
  type Delivery,
  keepDeliveryDays,
  type Webhook,
  type WebhookEvent,
  webhookEvents,
  webhookSecret,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { localTime } from "../dates.ts";
import { listOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

// Webhooks: what to tell another tool, and what became of each message.
export const hostOf = (url: string) => new URL(url).host;
export const hookBadge = (w: Webhook) =>
  w.stopped
    ? html`<span class="badge low">${w.stopped === "paused" ? "Paused" : "Stopped"}</span>`
    : w.last?.status === "waiting"
      ? html`<span class="badge">Sending</span>`
      : "";
const eventName = (event: string) =>
  event === "webhook.test"
    ? "Test message"
    : (webhookEvents[event as WebhookEvent]?.label ?? event);

/** Outside tools: telling them when something happens here. */
export function webhookRoutes(app: Hono, admin: Admin): void {
  const { hidden, broker, me, who, page, secret, options } = admin;

  const hookForm = (c: Context, w?: Webhook) => {
    const chosen = w?.events ?? ["content.published"];
    const areas = [...new Set(Object.values(webhookEvents).map((e) => e.area))];
    return html`<form method="post" action="/admin/webhooks" class="access-form hook-form"><div class="card">
      ${hidden(c)}${w ? html`<input type="hidden" name="id" value="${w.id}" />` : ""}
      <label>Which tool is it for? <input name="name" required maxlength="60" placeholder="Team chat" value="${w?.name ?? ""}" /></label>
      <label>Where to send it <input name="url" type="url" required maxlength="2000" placeholder="https://" pattern="https://.*" title="An address that starts with https://" autocomplete="off" spellcheck="false" value="${w?.url ?? ""}" aria-describedby="hook-url-help" /></label>
      <p class="muted" id="hook-url-help">The tool gives you this address, often under “webhook” in its settings. Keep it private.</p>
      <fieldset class="checks described"><legend>Tell it when</legend>
        ${areas.map(
          (area) =>
            html`<h3>${area}</h3>${Object.entries(webhookEvents)
              .filter(([, e]) => e.area === area)
              .map(
                ([id, e]) =>
                  html`<label class="check"><input type="checkbox" name="event" value="${id}" ${chosen.includes(id as WebhookEvent) ? "checked" : ""} /> <span><strong>${e.label}</strong> <span class="muted">${e.help}</span></span></label>`,
              )}`,
        )}
      </fieldset>
      <p class="muted">Each message says what happened and to which item. It never includes what you wrote, or anyone's name.</p>
      </div>
        <div class="actions"><button class="primary">${w ? "Save" : "Add webhook"}</button>${w ? "" : html`<a class="button quiet" href="/admin/keys">Cancel</a>`}</div>
        </form>`;
  };

  const hookPage = (c: Context, id: string, fresh = false) => {
    const w = broker.webhooks.get(me(), id);
    if (!w) return c.notFound();
    const sent = broker.webhooks.deliveries(me(), id);
    const stopped = {
      paused: "It's paused, so it isn't told about anything.",
      failing:
        "We stopped sending, because it hadn't answered for a day. Check the address, send a test, then start it again.",
      gone: "We stopped sending, because it answered that this address is no longer used. Get a new address from the tool.",
      maker: `${who(w.madeBy.id)} set it up and can't manage the site now. Check the address is one you trust, then save it to start it again.`,
    };
    const waiting = (d: Delivery) =>
      d.problem
        ? `${d.problem}. Next try ${localTime(d.nextAt ?? d.at)}.`
        : "It goes out in a few seconds.";
    const result = (d: Delivery) =>
      d.status === "sent"
        ? html`<span class="badge">Arrived</span>`
        : d.status === "failed"
          ? html`<span class="badge low">Didn't arrive</span> <span class="muted">${d.problem}.</span>`
          : html`<span class="badge">Waiting</span> <span class="muted">${waiting(d)}</span>`;
    const message = (d: Delivery) => {
      const again =
        d.status === "failed" && w.stopped !== "maker" && d.event !== "webhook.test"
          ? html`<form method="post" action="/admin/webhooks/${id}/resend">
              ${hidden(c)}
              <button name="message" value="${d.id}" aria-label="Send “${eventName(d.event)}” again">Send again</button>
            </form>`
          : "";
      return html`<li>
        <div>
          <strong>${eventName(d.event)}</strong> <span class="muted">${localTime(d.at)}</span>
          <p>${result(d)}</p>
        </div>
        ${again}
      </li>`;
    };
    const pause =
      w.stopped === "maker"
        ? ""
        : html`<form method="post" action="/admin/webhooks/${id}/pause">
            ${hidden(c)}
            <button name="paused" value="${w.stopped ? "no" : "yes"}">${w.stopped ? "Start again" : "Pause"}</button>
          </form>`;
    return page(c, {
      title: w.name,
      heading: html`${w.name} ${hookBadge(w)}`,
      back: ["Outside tools", "/admin/keys"],
      lede: w.stopped ? stopped[w.stopped] : `Tells ${hostOf(w.url)} when something happens.`,
      actions:
        w.stopped === "maker"
          ? ""
          : html`<form method="post" action="/admin/webhooks/${id}/test">${hidden(c)}<button class="primary">Send a test</button></form>`,
      body: html`${
        fresh
          ? html`<section class="card fresh-link">
            <h2>Copy the signing secret</h2>
            <p class="copy-row"><input readonly class="mono" value="${webhookSecret(secret, id)}" aria-label="The signing secret for ${w.name}" autocomplete="off" /><button type="button" class="primary" data-copy hidden>Copy secret</button></p>
            <p class="muted">
              This is the only time it's shown. If the tool asks for a secret, paste it there, so it can check
              that messages really come from your site. If it doesn't ask, you don't need it.
            </p>
          </section>`
          : ""
      }
      <section class="card"><h2>Recent messages</h2>
        ${
          sent.length
            ? html`<ul class="list">${sent.map(message)}</ul>
              <p class="muted">Kept for ${keepDeliveryDays} days. One that doesn't arrive is tried again for about a day.</p>`
            : html`<p class="muted">Nothing yet. Send a test to check that it works.</p>`
        }</section>
      <h2>What it sends</h2>
      ${hookForm(c, w)}
      <section class="card"><h2>${w.stopped ? "Start or remove it" : "Pause or remove it"}</h2>
        <p class="muted">What happens while it's paused isn't sent later. Removing it also removes its list of messages.</p>
        <div class="actions">
          ${pause}
          <form method="post" action="/admin/webhooks/${id}/remove" data-confirm="${`Remove the webhook ${w.name}? The tool stops hearing from your site.`}">
            ${hidden(c)}<button class="danger">Remove</button>
          </form>
        </div>
      </section>`,
    });
  };

  app.get("/admin/webhooks/new", (c) => {
    broker.webhooks.find(me());
    return page(c, {
      title: "Add a webhook",
      back: ["Outside tools", "/admin/keys"],
      lede: html`Your site sends a short message to the tool each time something
        you choose happens. <a href="https://contentflurry.com/docs/webhooks">Read the guide to webhooks</a>`,
      body: hookForm(c),
    });
  });

  app.get("/admin/webhooks/:id", (c) => {
    return hookPage(c, c.req.param("id"));
  });

  app.post("/admin/webhooks", (c) => {
    const body = formData(c);
    const typed = {
      name: String(body.name ?? ""),
      url: String(body.url ?? ""),
      events: listOf(body.event),
    };
    if (body.id) {
      const { id } = broker.webhooks.update(me(), String(body.id), typed);
      return c.redirect(`/admin/webhooks/${id}`);
    }
    const { id } = broker.webhooks.create(me(), typed);
    c.header("Cache-Control", "no-store");
    return hookPage(c, id, true);
  });

  app.post("/admin/webhooks/:id/:action", async (c) => {
    const id = c.req.param("id");
    const body = formData(c);
    switch (c.req.param("action")) {
      case "test":
        broker.webhooks.test(me(), id);
        await options.sendWebhook?.(id);
        break;
      case "resend":
        broker.webhooks.resend(me(), id, String(body.message ?? ""));
        await options.sendWebhook?.(id);
        break;
      case "pause":
        if (body.paused === "no") broker.webhooks.resume(me(), id);
        else broker.webhooks.pause(me(), id);
        break;
      case "remove":
        broker.webhooks.remove(me(), id);
        return c.redirect("/admin/keys");
      default:
        return c.notFound();
    }
    return c.redirect(`/admin/webhooks/${id}`);
  });
}
