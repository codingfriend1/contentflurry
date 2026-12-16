import type { Role } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { shortDate, when } from "../dates.ts";
import { listOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";
import { hookBadge, hostOf } from "./webhooks.ts";

// Keys for outside tools. The same steps as inviting a person: name it, choose roles, see
// what that adds up to, and get something to hand over once.
const keyDays = [
  ["30", "30 days"],
  ["90", "90 days"],
  ["365", "One year"],
] as const;
const keyChoice = (body: Record<string, unknown>) => ({
  roles: listOf(body.role) as Role[],
  publish: body.publish === "yes",
});

/** Outside tools: the keys they use to read and write here. */
export function keyRoutes(app: Hono, admin: Admin): void {
  const { accessTable, broker, me, page, roleName, who, hidden, originOf, fail, roleHelpOf } =
    admin;

  const keyPreview = (choice: { roles: readonly Role[]; publish: boolean }) =>
    html`<div data-access-preview aria-live="polite">${accessTable(broker.apiKeySummary(me(), choice), "this key")}</div>`;

  const keysPage = (c: Context, made?: { token: string; name: string }) => {
    const keys = broker.apiKeys(me());
    const hooks = broker.webhooks(me());
    return page(
      c,
      "Outside tools",
      html`${
        made
          ? html`<section class="card fresh-link"><h2>Copy the key for ${made.name}</h2>
            <p class="copy-row"><input readonly class="mono" value="${made.token}" aria-label="The key for ${made.name}" autocomplete="off" /><button type="button" class="primary" data-copy hidden>Copy key</button></p>
            <p class="muted">This is the only time it's shown. Paste it into the tool now. Anyone who has it can do what the key allows, so treat it like a password.</p></section>`
          : ""
      }
      <div class="page-head"><div><h1>Outside tools</h1>
        <p class="lede">Connect other apps and scripts to your site. A <strong>key</strong> lets a tool read and write here. A <strong>webhook</strong> tells a tool when something happens here.</p></div></div>
      <div class="tools-head"><h2>Keys</h2><a class="button" href="/admin/keys/new">Make a key</a></div>
      ${
        keys.length
          ? html`<section class="card"><ul class="rows key-rows">${keys.map(
              (
                k,
              ) => html`<li><div class="grow"><strong>${k.name}</strong> ${k.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}${k.publish ? html`<span class="badge">Can publish</span> ` : ""}${k.stopped ? html`<span class="badge low">${k.stopped === "ended" ? "Ended" : "Stopped"}</span>` : ""}
                <p class="muted">${k.stopped === "maker" ? `${who(k.madeBy.id)} made it and can't sign in now, so it doesn't work.` : `${k.stopped ? "Ended" : "Ends"} ${shortDate(k.expiresAt).replace("Today", "today")}. ${k.lastUsedAt ? `Last used ${shortDate(k.lastUsedAt).replace("Today", "today")}.` : "Not used yet."} Made by ${k.madeBy.id === me().id ? "you" : k.madeBy.name}.`} The key ends in <span class="mono">${k.hint}</span>.</p></div>
                <form method="post" action="/admin/keys/${k.id}/end" data-confirm="${`End the key for ${k.name}? The tool using it stops working straight away.`}">${hidden(c)}<button aria-label="End key: ${k.name}">End key</button></form></li>`,
            )}</ul></section>`
          : html`<section class="card empty"><p><strong>No keys.</strong> Only your team and Claude can change content.</p></section>`
      }
      <div class="tools-head"><h2>Webhooks</h2><a class="button" href="/admin/webhooks/new">Add a webhook</a></div>
      ${
        hooks.length
          ? html`<section class="card"><ul class="rows key-rows">${hooks.map(
              (
                w,
              ) => html`<li><div class="grow"><a href="/admin/webhooks/${w.id}"><strong>${w.name}</strong></a> ${hookBadge(w)}
                <p class="muted">Tells ${hostOf(w.url)} about ${w.events.length === 1 ? "one thing" : `${w.events.length} things`}. ${w.last ? `Last sent ${when(w.last.at)}.` : "Nothing sent yet."}</p></div>
                <a class="button" href="/admin/webhooks/${w.id}" aria-label="Open ${w.name}">Open</a></li>`,
            )}</ul></section>`
          : html`<section class="card empty"><p><strong>No webhooks.</strong> Add one to post to a chat, rebuild another site or start an automation when you publish.</p></section>`
      }
      <section class="card"><h2>Using a key</h2>
        <p>The tool sends its key with every request. To check that one works:</p>
        <pre tabindex="0"><code>curl -H "Authorization: Bearer YOUR_KEY" ${originOf(c)}/api/v1/me</code></pre>
        <p class="muted"><a href="https://contentflurry.com/guides/web-api">Read the guide to the web API</a></p></section>
      <section class="card"><h2>Connecting an AI agent</h2>
        <p>Claude Code, Codex, VS Code and others can work on your site with a key of their own. Give them this address and the key. In Claude Code:</p>
        <pre tabindex="0"><code>claude mcp add --transport http my-site ${originOf(c)}/mcp --header "Authorization: Bearer YOUR_KEY"</code></pre>
        <p class="muted"><a href="https://contentflurry.com/guides/ai-agents">How to connect each one</a></p></section>`,
    );
  };

  app.get("/admin/keys", (c) => {
    try {
      return keysPage(c);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/keys/new", (c) => {
    try {
      const start = { roles: ["contributor"] as Role[], publish: false };
      const roles = [
        ...(["editor", "author", "contributor", "viewer"] as Role[]),
        ...broker.customRoles(me()).map((r) => r.id),
      ];
      return page(
        c,
        "Make a key",
        html`<p class="crumb"><a href="/admin/keys">← Outside tools</a></p>
        <div class="page-head"><div><h1>Make a key</h1>
          <p class="lede">Use one key for each tool, so you can end one without stopping the rest.</p></div></div>
        <form method="post" action="/admin/keys" class="access-form with-preview" data-key-form><div class="card">
            ${hidden(c)}
            <label>Which tool is it for? <input name="name" required maxlength="60" placeholder="Sign-up form" /></label>
            <fieldset class="checks described choices"><legend>What it can work with</legend>
              ${roles.map((r) => html`<label class="check"><input type="checkbox" name="role" value="${r}" ${start.roles.includes(r) ? "checked" : ""} /> <span><strong>${roleName(r)}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`)}
              <p class="muted">Whatever its roles say, a key never deletes, and it publishes only if you allow that below. “Their own” means things this key made. To open only some items or fields, <a href="/admin/roles?new">make a role for it</a>.</p>
            </fieldset>
            <fieldset class="checks described"><legend>Publishing</legend>
              <label class="check"><input type="checkbox" name="publish" value="yes" /> <span><strong>Let it publish without asking</strong> <span class="muted">Off, what it writes waits as a draft for someone to look at. On, it publishes where its roles allow.</span></span></label>
            </fieldset>
            <label>Ends after <select name="days">${keyDays.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
            <p class="muted">Every key ends, so a forgotten one can't stay open. You can make a new one at any time.</p>
</div>
<aside class="card can-preview"><h2>What this key can do</h2>${keyPreview(start)}<p class="muted">It can never do more than you can, and it stops if you lose your access.</p></aside>
<div class="actions"><button class="primary">Make key</button><a class="button quiet" href="/admin/keys">Cancel</a></div>
</form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/keys/preview", (c) => {
    try {
      return c.html(keyPreview(keyChoice(formData(c))), 200, { "Cache-Control": "no-store" });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/keys", (c) => {
    const body = formData(c);
    const name = String(body.name ?? "").trim();
    try {
      const token = broker.createApiKey(me(), {
        name,
        ...keyChoice(body),
        days: Number(body.days),
      });
      c.header("Cache-Control", "no-store");
      return keysPage(c, { token, name });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/keys/:id/end", (c) => {
    try {
      broker.endApiKey(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/keys");
  });
}
