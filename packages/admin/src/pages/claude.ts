import { agentSwitches, can, typeName as label, type Role } from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import { listOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

/** What Claude may do. */
export function claudeRoutes(app: Hono, admin: Admin): void {
  const { broker, options, me, page, hidden, roleName, roleHelpOf, fail } = admin;

  app.get("/admin/claude", (c) => {
    const agent = broker.principal({
      id: options.agentId,
      kind: "agent",
      name: "Claude (desktop app)",
    });
    const manages = can(me(), "principals:manage");
    const asks = new Set(
      manages ? broker.sensitiveActions(me()).flatMap((x) => (x.asks ? [x.action] : [])) : [],
    );
    // Plugin data (subscribers and the like) isn't offered: agents can't touch it without a named grant.
    const publishable = Object.entries(broker.types).filter(
      ([t, d]) => d.kind === "collection" && !broker.isPrivateType(t),
    );
    // The roles it's kept within, if any.
    const within = agent.limits?.[0]?.roles;
    const roles = [
      ...(["editor", "author", "contributor", "viewer"] as Role[]),
      ...(manages ? broker.customRoles(me()).map((r) => r.id) : []),
    ];
    const allow = (permission: string, name: string, help: string) =>
      html`<label class="check"><input type="checkbox" name="allow" value="${permission}" ${agent.switchedOff?.includes(permission) ? "" : "checked"} /> <span><strong>${name}</strong> <span class="muted">${help}</span></span></label>`;
    return page(
      c,
      "Claude",
      html`<h1>What Claude can do</h1>
        ${agent.paused ? html`<p class="warning" role="status"><strong>Claude is paused.</strong> It can't read or change anything here until you let it carry on.</p>` : ""}
        <section class="card">
          <p>Claude works for whoever is asking, and can never do more than they can. These limits are Claude's own, so they hold whoever asks, including you. If you ask for something outside them, Claude is refused.</p>
          <p>Whatever you choose, Claude can never delete anything, manage people or roles, or do anything that asks for a passkey.</p>
          <form method="post" action="/admin/claude" class="access-form">
            ${hidden(c)}
            <fieldset class="checks described">
              <legend>What Claude can work with</legend>
              <label class="check"><input type="radio" name="reach" value="usual" ${within ? "" : "checked"} /> <span><strong>All your content</strong> <span class="muted">It reads everything and writes drafts, except for kinds you've kept from it in <a href="/admin/roles">Roles</a>.</span></span></label>
              <label class="check"><input type="radio" name="reach" value="roles" ${within ? "checked" : ""} /> <span><strong>Only what these roles allow</strong> <span class="muted">Claude stays inside them, as a person would. “Their own” means things Claude made.</span></span></label>
              <div class="limit-roles">
                ${roles.map((r) => html`<label class="check"><input type="checkbox" name="role" value="${r}" ${within?.includes(r) ? "checked" : ""} /> <span><strong>${roleName(r)}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`)}
                <p class="muted">To open only some items or fields, <a href="/admin/roles">make a role of your own</a> for Claude. A role here only narrows: publishing still needs a tick below.</p>
              </div>
            </fieldset>
            <fieldset class="checks described">
              <legend>What else Claude can do</legend>
              ${allow("media:write", "Add images and describe them", "A new image stays private until a live page shows it. Describing one that's on a live page takes a tick below.")}
              ${allow("theme:propose", "Suggest design changes", "You look at each one before it's used.")}
              ${allow("plugin:propose", "Suggest plugins", "You approve each one before it runs.")}
              ${allow("admin:open", "Open this admin already signed in", `It opens in your browser, signed in as you. ${broker.ownerHasPasskey() ? "Off, it asks for your passkey." : "Add a passkey on your account page before you turn this off."}`)}
            </fieldset>
            <fieldset>
              <legend>Let Claude publish without asking you</legend>
              ${publishable.map(
                ([t]) =>
                  html`<label class="check"><input type="checkbox" name="publish" value="${t}" ${agent.grants?.includes(`content:publish:${t}`) ? "checked" : ""} /> ${label(t)}${asks.has(`content:publish:${t}`) ? html` <span class="muted">Asks for a passkey, so Claude can't</span>` : ""}</label>`,
              )}
            </fieldset>
            <p class="warning">If Claude reads a page or email with hidden instructions, it could publish something you didn't intend. Leave these off unless you check Claude's work anyway.</p>
            <button class="primary">Save</button>
          </form>
        </section>
        <section class="card">
          <h2>${agent.paused ? "Let Claude carry on" : "Pause Claude"}</h2>
          <p>${agent.paused ? "Claude gets back what you chose above. Anything it had scheduled stays cancelled." : "Stops Claude at once, and cancels anything it has scheduled. What it already made stays."}</p>
          <form method="post" action="/admin/claude/pause">${hidden(c)}<button name="paused" value="${agent.paused ? "no" : "yes"}">${agent.paused ? "Let Claude carry on" : "Pause Claude"}</button></form>
        </section>`,
    );
  });

  app.post("/admin/claude", (c) => {
    const body = formData(c);
    const allowed = listOf(body.allow);
    try {
      broker.setGrants(
        me(),
        options.agentId,
        listOf(body.publish)
          .filter((t) => broker.types[t])
          .map((t) => `content:publish:${t}`),
        body.reach
          ? {
              roles: body.reach === "roles" ? (listOf(body.role) as Role[]) : null,
              off: agentSwitches.filter((s) => !allowed.includes(s)),
            }
          : undefined,
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/claude");
  });

  app.post("/admin/claude/pause", (c) => {
    try {
      broker.pauseAgent(me(), options.agentId, formData(c).paused !== "no");
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/claude");
  });
}
