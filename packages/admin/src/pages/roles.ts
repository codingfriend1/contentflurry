import { createHash } from "node:crypto";
import {
  ContentFlurryError,
  conditionOps,
  conditionsOf,
  confirmMinutes,
  keyIdPrefix,
  typeName as label,
  listed,
  type SavedRole,
  type Sentence,
  type Verb,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { addressOf, areaWords, countOf, listOf, sentenceFrom } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

// Tells one line from another, so a page left open can't change a different one.
const markOf = (s: Sentence) =>
  createHash("sha256").update(JSON.stringify(s)).digest("hex").slice(0, 16);
const pageOf = (role: string) => `/admin/roles?edit=${encodeURIComponent(role)}`;
const lineOf = (role: string, which: Record<string, string> = {}) =>
  `/admin/roles/line?${new URLSearchParams({ role, ...which })}`;

const contentVerbWords = [
  ["see", "See drafts", "And everything that's live."],
  ["write", "Write", "Make new ones and change existing ones. What they write waits as a draft."],
  ["publish", "Publish", "And unpublish, and schedule."],
  ["delete", "Delete", "It goes to the trash first."],
] as const;

/** Roles: a list of lines in plain words, each opening something. What no line opens is closed. */
export function roleRoutes(app: Hono, admin: Admin): void {
  const { broker, me, page, hidden, button, typeName, roleTypes, savedRoles } = admin;
  const { describeSentence, roleHelpOf, conditionInput, fieldName } = admin;

  const contentOf = (s: Sentence) => listed(s.on).filter((on) => broker.types[on]);
  const savedRole = (id: string) => {
    const role = savedRoles().find((r) => r.id === id);
    if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id });
    return role;
  };

  const agentLink = (a: { id: string; name: string }) =>
    a.id.startsWith(keyIdPrefix)
      ? html`<a href="/admin/keys">${a.name}</a> (a key)`
      : html`<a href="/admin/claude">Claude</a>`;

  app.get("/admin/roles", (c) => {
    const edit = c.req.query("edit");
    if (edit) return rolePage(c, savedRole(edit));
    if (c.req.query("new") !== undefined) return newRole(c);
    const closed = broker.unopened(me());
    const chosen = broker.sensitiveActions(me()).filter((x) => x.asks).length;
    const countKeys = (r: SavedRole) => r.agents.filter((a) => a.id.startsWith(keyIdPrefix)).length;
    const held = (r: SavedRole) =>
      [
        r.agents.some((a) => !a.id.startsWith(keyIdPrefix)) ? "Claude" : "",
        r.people ? countOf(r.people, "person", "people") : "",
        r.groups ? countOf(r.groups, "group") : "",
        countKeys(r) ? countOf(countKeys(r), "key") : "",
      ]
        .filter(Boolean)
        .join(", ") || "Nobody";
    const about = (r: SavedRole) =>
      html`<span class="grow"><strong>${r.name}</strong><span class="muted">${roleHelpOf(r)}</span></span>
        <span class="muted nowrap">${held(r)}</span>`;
    return page(
      c,
      "Roles",
      html`<div class="page-head"><div><h1>Roles</h1>
            <p class="lede">A role says what someone can do. Everything is closed until a role opens it, and someone with several roles has what each of them opens.</p></div>
            <a class="button primary" href="/admin/roles?new">Make a role</a></div>
          <section class="card"><ul class="rows">${broker
            .roles(me())
            .map((r) =>
              r.fixed
                ? html`<li><div class="row-fixed">${about(r)}</div></li>`
                : html`<li><a href="${pageOf(r.id)}">${about(r)}</a></li>`,
            )}</ul>
            <p class="muted">Owner and Manager always open everything. The others are yours to change or remove.</p></section>
          ${
            closed.length
              ? html`<section class="card"><h2>Closed for now</h2>
                  <p class="muted">No role opens these, so only the owner and managers can work with them.</p>
                  <ul class="list">${closed.map(
                    (t) =>
                      html`<li><div class="grow"><strong>${typeName(t)}</strong></div><a class="button" href="/admin/roles/type/${t}" aria-label="Choose who works with ${typeName(t).toLowerCase()}">Choose who</a></li>`,
                  )}</ul></section>`
              : ""
          }
          <section class="card"><ul class="rows"><li><a href="/admin/roles/confirm">
              <span class="grow"><strong>Actions that ask for a passkey</strong><span class="muted">Giving someone access always asks. ${chosen ? `You also chose ${countOf(chosen, "action")}.` : "You can add others, such as publishing pages."}</span></span></a></li></ul></section>`,
    );
  });

  const nameFields = (role?: SavedRole) => html`<div class="filters">
      <label>Name <input name="name" required maxlength="60" value="${role?.name ?? ""}" placeholder="Book editor" /></label>
      <label class="grow">What it's for <input name="description" maxlength="200" value="${role?.description ?? ""}" placeholder="Writes and publishes books" /></label>
    </div>`;

  const newRole = (c: Context) =>
    page(
      c,
      "Make a role",
      html`<p class="crumb"><a href="/admin/roles">← Roles</a></p>
        <h1>Make a role</h1>
        <form method="post" action="/admin/roles/save" class="card role-form">
          ${hidden(c)}
          ${nameFields()}
          <label class="field">Start from <select name="from"><option value="">Nothing open</option>${savedRoles().map((r) => html`<option value="${r.id}">${r.name}</option>`)}</select></label>
          <p class="muted">Next, choose what it opens.</p>
          <div class="actions"><button class="primary">Make role</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
        </form>`,
    );

  function rolePage(c: Context, role: SavedRole) {
    const holders = broker.people(me()).filter((p) => p.roles.includes(role.id));
    const groups = broker.groups(me()).filter((g) => g.roles.includes(role.id));
    const opens = (key: string) => {
      const [verb, area = ""] = key.split(" ");
      return role.sentences.some(
        (s) => listed(s.can).includes(verb as Verb) && listed(s.on).includes(area),
      );
    };
    const lines = role.sentences.flatMap((s, i) => {
      const on = contentOf(s);
      return on.length ? [{ i, words: describeSentence({ ...s, on }), mark: markOf(s) }] : [];
    });
    return page(
      c,
      role.name,
      html`<p class="crumb"><a href="/admin/roles">← Roles</a></p>
        <div class="page-head"><div><h1>${role.name}</h1>
          ${role.people ? html`<p class="lede">${countOf(role.people, "person has", "people have")} this role. Changes apply to them straight away.</p>` : ""}</div>
          <a class="button" href="${addressOf(`role:${role.id}`)}">Check access</a></div>
        <section class="card"><h2>Content</h2>
          ${
            lines.length
              ? html`<ul class="list role-lines">${lines.map(
                  (l) => html`<li><div class="grow">${l.words}</div>
                    <div class="row-actions"><a class="button" href="${lineOf(role.id, { n: String(l.i), was: l.mark })}" aria-label="Edit: ${l.words}">Edit</a>
                    ${button(c, `/admin/roles/line/remove?${new URLSearchParams({ role: role.id, n: String(l.i), was: l.mark })}`, "Remove", "", `Remove this? People with the role lose it straight away. “${l.words}”`)}</div></li>`,
                )}</ul>`
              : html`<p><strong>No content yet.</strong> <span class="muted">Add a line for what this role should open.</span></p>`
          }
          <div class="actions"><a class="button" href="${lineOf(role.id)}">Open more content</a></div>
          <p class="muted">Lines only add to each other. None takes away what another opens.</p>
        </section>
        <form method="post" action="/admin/roles/save" class="card role-form">
          ${hidden(c)}<input type="hidden" name="id" value="${role.id}" />
          <h2>The rest</h2>
          ${nameFields(role)}
          <fieldset class="checks plain"><legend>It can also</legend>
            ${areaWords.map(([key, words]) => html`<label class="check"><input type="checkbox" name="also" value="${key}" ${opens(key) ? "checked" : ""} /> ${words.charAt(0).toUpperCase()}${words.slice(1)}</label>`)}
          </fieldset>
          <p class="muted">People, plugins, settings and backups stay with the owner and managers.</p>
          <div class="actions"><button class="primary">Save changes</button></div>
        </form>
        <section class="card"><h2>Who has it</h2>
          ${role.agents.length ? html`<p>${role.agents.map((a, i) => html`${i ? ", " : ""}${agentLink(a)}`)}</p>` : ""}
          ${
            holders.length || groups.length
              ? html`<p>${holders.map((p, i) => html`${i ? ", " : ""}<a href="/admin/people/${p.id}">${p.name}</a>`)}${groups.length ? html`${holders.length ? ". " : ""}Given by ${groups.map((g, i) => html`${i ? ", " : ""}<a href="/admin/groups?edit=${encodeURIComponent(g.id)}">${g.name}</a>`)}` : ""}</p>
                <p class="muted">You can delete this role once nobody has it.</p>`
              : role.agents.length
                ? ""
                : html`<p class="muted">No person or group. Give it to someone on their page under <a href="/admin/people">People</a>.</p>
                ${button(c, `/admin/roles/delete?id=${encodeURIComponent(role.id)}`, "Delete role", "danger", `Delete the role ${role.name}?`)}`
          }
        </section>`,
    );
  }

  app.post("/admin/roles/save", (c) => {
    const body = formData(c);
    const named = { name: String(body.name ?? ""), description: String(body.description ?? "") };
    if (!body.id) {
      const from = body.from ? savedRole(String(body.from)) : undefined;
      const id = broker.saveRole(me(), { ...named, sentences: from?.sentences ?? [] });
      return c.redirect(`${pageOf(id)}&done=saved`);
    }
    const role = savedRole(String(body.id));
    // The boxes are the parts of the site, so what the lines say about content stays.
    const content = role.sentences.flatMap((s) => {
      const on = contentOf(s);
      return on.length ? [{ ...s, on }] : [];
    });
    const also = Map.groupBy(listOf(body.also), (key) => key.split(" ")[1] ?? "");
    const rest = [...also].map(([on, keys]) => ({
      can: keys.map((key) => key.split(" ")[0] as Verb),
      on,
    }));
    broker.saveRole(me(), { ...named, id: role.id, sentences: [...content, ...rest] });
    return c.redirect("/admin/roles?done=updated");
  });

  app.post("/admin/roles/delete", (c) => {
    broker.deleteRole(me(), c.req.query("id") ?? "");
    return c.redirect("/admin/roles?done=removed");
  });

  /** The role, and the line of it that a page is about, if it's one that's there. */
  const roleAndLine = (
    id: string | undefined,
    n: string | undefined,
    was: string | undefined,
  ): { role: SavedRole; index: number; line: Sentence | undefined } => {
    const role = savedRole(id ?? "");
    if (!n) return { role, index: -1, line: undefined };
    const line = role.sentences[Number(n)];
    if (!line || markOf(line) !== was)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: "it was changed on another page; go back to the role and try again",
      });
    return { role, index: Number(n), line };
  };

  // One line. With one kind of content it can also say which items and fields, since those are that
  // kind's own.
  app.get("/admin/roles/line", (c) => {
    const { role, index, line } = roleAndLine(
      c.req.query("role"),
      c.req.query("n"),
      c.req.query("was"),
    );
    const kinds = line ? contentOf(line) : [];
    const one = c.req.query("type") ?? (kinds.length === 1 ? kinds[0] : undefined);
    const def = one ? broker.types[one] : undefined;
    if (one && (!def || !broker.roleTypes().includes(one))) return c.notFound();
    const can = new Set<string>(line ? listed(line.can) : ["see", "write"]);
    const now = new Map(conditionsOf(line?.where, def).map((w) => [w.field, w]));
    const fields = Object.entries(def?.fields ?? {});
    const name = one ? typeName(one) : "";
    const back = pageOf(role.id);
    return page(
      c,
      `What ${role.name} opens`,
      html`<p class="crumb"><a href="${back}">← ${role.name}</a></p>
          <h1>${line ? "Change" : "Add"} what ${role.name} opens</h1>
          <form method="post" action="/admin/roles/line" class="some-form with-preview" data-rule-form="/admin/roles/line/preview">
            ${hidden(c)}
            <input type="hidden" name="role" value="${role.id}" />
            ${line ? html`<input type="hidden" name="n" value="${index}" /><input type="hidden" name="was" value="${markOf(line)}" />` : ""}
            <div class="some-parts">
            <section class="card"><h2>Which content</h2>
              ${
                one
                  ? html`<input type="hidden" name="on" value="${one}" /><p><strong>${name}</strong> ${line ? "" : html`<a class="button small" href="${lineOf(role.id)}">Choose several kinds</a>`}</p>`
                  : html`<fieldset class="checks plain kinds"><legend class="sr-only">Kinds of content</legend>${roleTypes().map(([t, words]) => html`<label class="inline"><input type="checkbox" name="on" value="${t}" ${kinds.includes(t) ? "checked" : ""} /> ${words}</label>`)}</fieldset>`
              }
              <label class="field">Whose <select name="whose">
                <option value="">Anyone's</option>
                <option value="shared" ${line?.whose === "shared" ? "selected" : ""}>Their own, and what's shared with them</option>
                <option value="own" ${line?.whose === "own" ? "selected" : ""}>Only their own</option>
              </select></label>
              ${
                one
                  ? html`<div class="conditions" data-conditions>
                      <h3>Only when</h3>
                      <p class="muted">Leave this empty to open all of them. With more than one, all must be true, before and after a change.</p>
                      ${fields.filter(([, f]) => conditionOps[f.kind]).map(([n, f]) => conditionInput(one, n, f, now.get(n)))}
                    </div>`
                  : ""
              }
            </section>
            <section class="card"><h2>What they can do</h2>
              <fieldset class="checks plain choices"><legend class="sr-only">What they can do</legend>
                ${contentVerbWords.map(([v, words, help]) => html`<label class="check"><input type="checkbox" name="can" value="${v}" ${can.has(v) ? "checked" : ""} /> <span><strong>${words}</strong><span class="muted">${help}</span></span></label>`)}
              </fieldset>
            </section>
            ${
              one
                ? html`<section class="card field-grid"><h2>Which fields</h2>
                    <fieldset class="checks plain every"><legend class="sr-only">Which fields</legend>
                      <label class="check"><input type="radio" name="every" value="all" ${line?.fields ? "" : "checked"} /> Every field, also ones added later</label>
                      <label class="check"><input type="radio" name="every" value="some" ${line?.fields ? "checked" : ""} /> Only these</label>
                    </fieldset>
                    <fieldset class="checks plain levels"><legend class="sr-only">Fields</legend>${fields.map(([n]) => html`<label class="inline"><input type="checkbox" name="field" value="${n}" ${line?.fields?.includes(n) ? "checked" : ""} /> ${fieldName(one, n)}</label>`)}
                      <p class="muted">The title always shows, to tell items apart. To let them see more than they can change, add a second line that only sees.</p></fieldset>
                  </section>`
                : html`<section class="card"><h2>Only some items or fields?</h2>
                    <p class="muted">Such as the tags but not the body, or only recipes for dinner. Pick one kind of content to choose them.</p>
                    <p class="kind-links">${roleTypes().map(([t, words]) => html`<a class="button small" href="${lineOf(role.id, { type: t })}">${words}</a> `)}</p></section>`
            }
            </div>
            <aside class="card can-preview"><h2>In plain words</h2><div data-access-preview aria-live="polite"><p>${line || one ? describeSentence(line ? { ...line, on: kinds } : { can: ["see", "write"], on: one ?? "" }) : "Choose what it opens."}</p></div>
              <p class="muted">The published site is the same for everyone. This is about the admin.</p></aside>
            <div class="actions"><button class="primary">Save</button><a class="button quiet" href="${back}">Cancel</a></div>
          </form>`,
    );
  });

  // What the choices on the page would open, in words, before they're saved.
  app.post("/admin/roles/line/preview", (c) => {
    const line = sentenceFrom(broker.types, formData(c));
    // Asking for the roles checks that they may be looked at.
    savedRoles();
    const ready = contentOf(line).length && listed(line.can).length;
    return c.html(
      html`<div data-access-preview><p>${ready ? describeSentence(line) : "Choose what it opens."}</p></div>`,
      200,
      { "Cache-Control": "no-store" },
    );
  });

  app.post("/admin/roles/line", (c) => {
    const body = formData(c);
    const text = (key: string) =>
      typeof body[key] === "string" ? (body[key] as string) : undefined;
    const { role, index, line } = roleAndLine(text("role"), text("n"), text("was"));
    const next = sentenceFrom(broker.types, body);
    // What the line said about other parts of the site is on the role's page, and stays.
    const rest = line ? listed(line.on).filter((on) => !broker.types[on]) : [];
    const sentences = line
      ? role.sentences.flatMap((s, i) =>
          i === index ? [next, ...(rest.length ? [{ can: s.can, on: rest }] : [])] : [s],
        )
      : [...role.sentences, next];
    broker.saveRole(me(), { ...role, sentences });
    return c.redirect(`${pageOf(role.id)}&done=updated`);
  });

  app.post("/admin/roles/line/remove", (c) => {
    const { role, index, line } = roleAndLine(
      c.req.query("role"),
      c.req.query("n"),
      c.req.query("was"),
    );
    const rest = line ? listed(line.on).filter((on) => !broker.types[on]) : [];
    broker.saveRole(me(), {
      ...role,
      sentences: role.sentences.flatMap((s, i) =>
        i === index ? (rest.length ? [{ can: s.can, on: rest }] : []) : [s],
      ),
    });
    return c.redirect(`${pageOf(role.id)}&done=updated`);
  });

  // Who works with one kind of content, such as a new one that no role opens yet.
  app.get("/admin/roles/type/:type", (c) => {
    const type = c.req.param("type");
    if (!broker.roleTypes().includes(type)) return c.notFound();
    const name = typeName(type);
    const lower = name.toLowerCase();
    const about = (r: SavedRole) =>
      r.sentences.filter((s) => listed(s.on).includes(type)).map((s) => ({ ...s, on: type }));
    return page(
      c,
      `Who works with ${lower}?`,
      html`<p class="crumb"><a href="/admin/roles">← Roles</a></p>
        <h1>Who works with ${lower}?</h1>
        <form method="post" action="/admin/roles/type/${type}" class="card">
          ${hidden(c)}
          <h2>The quick way</h2>
          <label class="field">The same people as <select name="like">${roleTypes()
            .filter(([t]) => t !== type)
            .map(
              ([t, words]) =>
                html`<option value="${t}" ${t === "post" ? "selected" : ""}>${words}</option>`,
            )}</select></label>
          <p class="muted">Every role that opens those opens ${lower} in the same way.</p>
          <button class="primary">Open ${lower} to them</button>
        </form>
        <section class="card"><h2>Role by role</h2>
          <ul class="list role-lines">${savedRoles().map(
            (r) =>
              html`<li><div class="grow"><strong>${r.name}</strong> <span class="muted">${about(r).map(describeSentence).join(" ") || "Closed."}</span></div>
                <a class="button" href="${about(r).length ? pageOf(r.id) : lineOf(r.id, { type })}" aria-label="${about(r).length ? "Change" : "Open"} ${lower} for ${r.name}">${about(r).length ? "Change" : "Open"}</a></li>`,
          )}</ul>
          <p class="muted">The owner and managers always can. Anything published can still be seen by everyone who can see your site.</p></section>`,
    );
  });

  app.post("/admin/roles/type/:type", (c) => {
    broker.openLike(me(), c.req.param("type"), String(formData(c).like ?? ""));
    return c.redirect("/admin/roles?done=updated");
  });

  // Which actions ask for a passkey, beyond the ones that always do.
  app.get("/admin/roles/confirm", (c) => {
    const actions = new Map(
      broker.sensitiveActions(me()).map((x) => [`${x.verb} ${x.on}`, x.asks]),
    );
    const box = (action: string, text: string, where = "") =>
      actions.has(action)
        ? html`<label class="check"><input type="checkbox" name="ask" value="${action}" ${actions.get(action) ? "checked" : ""} ${where ? html`aria-label="${text} ${where}"` : ""} /> ${text}</label>`
        : "";
    const site: Record<string, string> = {
      "publish design": "Changing the live design",
      "publish site": "Changing the live site settings",
      "manage themes": "Switching the theme",
    };
    // What there's only one of, such as the menus, is under the whole site.
    const single = (action: string) =>
      broker.types[action.split(" ")[1] ?? ""]?.kind !== "collection";
    return page(
      c,
      "Actions that ask for a passkey",
      html`<p class="crumb"><a href="/admin/roles">← Roles</a></p>
        <div class="page-head"><div><h1>Actions that ask for a passkey</h1>
        <p class="lede">Before these, people touch their passkey again, unless they did in the last ${confirmMinutes} minutes. It protects your site if someone gets hold of a browser that's signed in.</p></div></div>
        <section class="card">
          <h2>Always</h2>
          <p>Inviting, changing or removing people. Making or changing roles. Changing what Claude can do. Approving a plugin or switching its version. Restoring a backup. Downloading or erasing someone's data.</p>
          <p class="muted">These can't be turned off, because someone who stole a signed-in browser would turn them off first.</p>
        </section>
        <form method="post" action="/admin/roles/confirm" class="card">
          ${hidden(c)}
          <h2>Your choices</h2>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Content</th><th colspan="2">Ask before</th></tr></thead>
            <tbody>${roleTypes()
              .filter(([t]) => broker.types[t]?.kind === "collection")
              .map(
                ([t, name]) => html`<tr><th scope="row">${name}</th>
                <td>${box(`publish ${t}`, "Publishing", name)}</td>
                <td>${box(`delete ${t}`, "Deleting", name)}</td></tr>`,
              )}</tbody>
          </table></div>
          <h3>The whole site</h3><div class="checks" role="group" aria-label="The whole site">
            ${[...actions.keys()].filter(single).map((a) => box(a, site[a] ?? `Publishing ${label(a.split(" ")[1] ?? "").toLowerCase()}`))}
          </div>
          <p class="muted">Publishing includes unpublishing and scheduling. <strong>Claude and plugins can't do anything ticked here</strong>, even if a role lets them publish, because nobody is there to confirm. Their work waits as a draft.</p>
          <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
        </form>`,
    );
  });
  app.post("/admin/roles/confirm", (c) => {
    broker.setSensitiveActions(me(), listOf(formData(c).ask));
    return c.redirect("/admin/roles?done=updated");
  });
}
