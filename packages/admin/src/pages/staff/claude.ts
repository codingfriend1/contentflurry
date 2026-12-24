import { isData, type Permission } from "@contentflurry/core";
import { Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";
import { listOf } from "../../role-words.ts";
import { formData } from "../../session.ts";

/** At /admin/claude: what Claude may do. */
export const claude = new Hono<AdminEnv>();

/** What lets an AI helper ask its person to approve one change to settings (D-250). */
const asks: Permission = {
  can: ["write"],
  tables: ["settings"],
  fields: ["all"],
  whose: "any",
  if: true,
  needsApproval: true,
};
const asksFor = (permissions: readonly Permission[]) =>
  permissions.some((p) => isData(p) && p.needsApproval);

claude.get("/", (c) => {
  const { broker, options, page, hidden, savedRoles, roleHelpOf } = c.var;
  const agent = broker.principal({
    id: options.agentId,
    kind: "agent",
    name: "Claude (desktop app)",
  });
  const roles = agent.roles ?? [];
  const opens = broker.agents.opensAdmin(options.agentId);
  const publishes = broker.roles.types().some((t) => broker.may(agent, "publish", t));
  const asking = broker.mayAskFor(agent, "settings");
  return page(c, {
    title: "Claude",
    heading: "What Claude can do",
    body: html`${
      agent.paused
        ? html`<p class="warning" role="status"><strong>Claude is paused.</strong> It can't read or change
        anything here until you let it carry on.</p>`
        : ""
    }
        <section class="card">
          <p>Claude has roles, like a person. It works for whoever is asking, so it can do what its roles open and that person can do too, and nothing more.</p>
          <form method="post" action="/admin/claude" class="access-form">
            ${hidden(c)}
            <fieldset class="checks described choices">
              <legend>Claude's roles</legend>
              ${savedRoles().map((r) => html`<label class="check"><input type="checkbox" name="role" value="${r.id}" ${roles.includes(r.id) ? "checked" : ""} /> <span><strong>${r.name}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`)}
            </fieldset>
            ${
              publishes
                ? html`<p class="warning">Claude can publish without asking you.
                  If it reads a page or email with hidden instructions, it could publish something you didn't intend.</p>`
                : html`<p class="muted">Claude can't publish with these. What it writes waits as a draft for you.</p>`
            }
            <button class="primary">Save</button>
          </form>
          <p>${roles.map((r) => html`<a class="button" href="/admin/roles?edit=${encodeURIComponent(r)}">Change the ${broker.roles.label(r)} role</a> `)}</p>
          <p class="muted">Whatever its roles say, Claude can never manage people or roles, choose the plugins that run,
            or change the site's settings or backups by itself.</p>
        </section>
        <section class="card">
          <h2>Asking you to approve a change</h2>
          <p>${asking ? "Claude can ask you for one change to the site's settings at a time, such as adding a webhook or backups off the server. You read what it will do and approve it with your passkey." : "Claude can't ask you to approve changes to the site's settings."}
            <a href="/admin/approvals">See what's waiting</a>.</p>
          <form method="post" action="/admin/claude/asks">${hidden(c)}<button name="asks" value="${asking ? "no" : "yes"}">${asking ? "Stop Claude asking" : "Let Claude ask"}</button></form>
        </section>
        <section class="card">
          <h2>Claude on the web and other AI apps</h2>
          <p>In Claude, add a connector with this site's address followed by <code>/mcp</code>. Your site opens, and you allow it with your passkey.
            It then works as Claude, for whoever allowed it.</p>
          <p><a href="/admin/account">Your account</a> lists the apps that work for you, where you can end them.</p>
        </section>
        <section class="card">
          <h2>Opening this admin</h2>
          <p>${opens ? "You can ask Claude to open this admin, already signed in as you." : "Claude can't open this admin for you."} It only works when you own the site.</p>
          ${opens && !broker.passkeys.ownerHasOne() ? html`<p class="muted">For now that's how you get in. <a href="/admin/account">Add a passkey</a> before you turn it off.</p>` : ""}
          <form method="post" action="/admin/claude/admin">${hidden(c)}<button name="opens" value="${opens ? "no" : "yes"}">${opens ? "Stop Claude opening it" : "Let Claude open it"}</button></form>
        </section>
        <section class="card">
          <h2>${agent.paused ? "Let Claude carry on" : "Pause Claude"}</h2>
          <p>${agent.paused ? "Claude gets back what you chose above. Anything it had scheduled stays cancelled." : "Stops Claude at once, and cancels anything it has scheduled. What it already made stays."}</p>
          <form method="post" action="/admin/claude/pause">${hidden(c)}<button name="paused" value="${agent.paused ? "no" : "yes"}">${agent.paused ? "Let Claude carry on" : "Pause Claude"}</button></form>
        </section>`,
  });
});

claude.post("/", (c) => {
  const { broker, options, me } = c.var;
  broker.agents.update(me, options.agentId, { roles: listOf(formData(c).role) });
  return c.redirect("/admin/claude");
});

claude.post("/asks", (c) => {
  const { broker, options, me } = c.var;
  const agent = broker.principal({ id: options.agentId, kind: "agent", name: "Claude" });
  const roles = agent.roles ?? [];
  const asking = broker.roles.find(me).filter((r) => asksFor(r.permissions));
  const kept = roles.filter((id) => !asking.some((r) => r.id === id));
  const role =
    asking.find((r) => r.permissions.length === 1) ??
    broker.roles.create(me, { name: "Asks for approval", permissions: [asks] });
  broker.agents.update(me, options.agentId, {
    roles: formData(c).asks === "yes" ? [...kept, role.id] : kept,
  });
  return c.redirect("/admin/claude");
});

claude.post("/admin", (c) => {
  const { broker, options, me } = c.var;
  broker.agents.update(me, options.agentId, { opensAdmin: formData(c).opens === "yes" });
  return c.redirect("/admin/claude");
});

claude.post("/pause", (c) => {
  const { broker, options, me } = c.var;
  if (formData(c).paused === "no") broker.agents.resume(me, options.agentId);
  else broker.agents.pause(me, options.agentId);
  return c.redirect("/admin/claude");
});
