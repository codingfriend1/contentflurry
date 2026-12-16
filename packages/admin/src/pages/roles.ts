import { createHash } from "node:crypto";
import {
  type Condition,
  ContentFlurryError,
  conditionOps,
  confirmMinutes,
  typeName as label,
  type Role,
  type RoleRule,
  rolePermissions,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import {
  addressOf,
  andList,
  countOf,
  extras,
  levelOf,
  levels,
  reachCell,
  ruleFrom,
  stepOf,
  stepReaches,
  steps,
  verbs,
} from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

// Tells one saved rule from another, so a page left open can't change a different one.
const ruleMark = (r: RoleRule) =>
  createHash("sha256").update(JSON.stringify(r)).digest("hex").slice(0, 16);
// Choosing items and fields for one kind of content, and which kinds are still to be chosen after it.
const somePage = (role: string, which: Record<string, string>, next: string[] = []) =>
  `/admin/roles/some?${new URLSearchParams({ role, ...which, ...(next.length ? { next: next.join() } : {}) })}`;

const staleRule = (name: string) =>
  new ContentFlurryError("CF-AUTH004", {
    name,
    reason: "it was changed on another page; go back to the role and try again",
  });

/** Roles: what each one can do, and rules for only some of the content. */
export function roleRoutes(app: Hono, admin: Admin): void {
  const {
    broker,
    me,
    page,
    describeRole,
    typeName,
    fail,
    roleTypes,
    hidden,
    describeRule,
    button,
    conditionInput,
    describeCondition,
    fieldName,
  } = admin;

  app.get("/admin/roles", (c) => {
    try {
      const edit = c.req.query("edit");
      const roles = broker.customRoles(me());
      const editing = roles.find((r) => r.id === edit);
      if (editing || c.req.query("new") !== undefined) return rolePage(c, editing);
      const people = broker.people(me());
      const access = broker.typeAccess(me());
      const waiting = access.filter((t) => t.choice === "new").length;
      const chosen = broker.sensitiveActions(me()).filter((x) => x.asks).length;
      const builtIn: Role[] = ["owner", "admin", "editor", "author", "contributor", "viewer"];
      const alsoText: Record<string, string> = {
        owner: "Everything, and can’t be removed",
        admin: "People, plugins, settings",
        editor: "Images, redirects",
        author: "Images",
      };
      return page(
        c,
        "Roles",
        html`<div class="page-head"><div><h1>Roles</h1>
            <p class="lede">A role says what someone can do. Give it to a person, or to a group of people.</p></div>
            <a class="button primary" href="/admin/roles?new">Make a role</a></div>
          <section class="card">
            <h2>Ready to use</h2>
            <table class="can">
              <thead><tr><th scope="col">Role</th>${verbs.map(([, l]) => html`<th scope="col">${l}</th>`)}<th scope="col">Also</th></tr></thead>
              <tbody>${builtIn.map((r) => {
                const n = people.filter((p) => p.roles.includes(r)).length;
                const perms =
                  r === "owner" || r === "admin"
                    ? verbs.map(([v]) => `content:${v}:*`)
                    : (rolePermissions[r] ?? []);
                return html`<tr><th scope="row">${label(r)}<span class="muted">${n ? countOf(n, "person", "people") : "Nobody"}</span></th>
                  ${verbs.map(([v, l]) => reachCell(l, levelOf(perms, v, "*") || "none"))}
                  <td data-label="Also" class="also">${alsoText[r] ?? "Nothing else"}</td></tr>`;
              })}</tbody>
            </table>
          </section>
          <section class="card">
            <h2>Your own</h2>
            ${
              roles.length
                ? html`<ul class="rows">${roles.map(
                    (r) => html`<li><a href="/admin/roles?edit=${encodeURIComponent(r.id)}">
                      <span class="grow"><strong>${r.name}</strong><span class="muted">${r.description || describeRole(r.permissions, r.rules)}</span></span>
                      <span class="muted nowrap">${r.people || r.groups ? [r.people ? countOf(r.people, "person", "people") : "", r.groups ? countOf(r.groups, "group") : ""].filter(Boolean).join(", ") : "Nobody"}</span></a></li>`,
                  )}</ul>`
                : html`<p class="muted">Make one when someone needs something in between, such as writing books but not posts.</p>`
            }
          </section>
          <section class="card">
            <h2>Rules for everyone</h2>
            <details class="rule" ${waiting ? "open" : ""}>
              <summary><strong>Who can work with each kind of content</strong> <span class="muted">${waiting ? `${countOf(waiting, "new kind")} to decide about` : access.some((t) => t.choice === "chosen") ? `${access.filter((t) => t.choice === "chosen").length} limited to roles you chose` : "The usual roles, for all of it"}</span></summary>
              <ul class="list">${access.map(
                (t) => html`<li>
                  <div class="grow"><strong>${typeName(t.type)}</strong> <span class="muted">· ${
                    t.choice === "usual"
                      ? "The usual roles"
                      : t.choice === "new"
                        ? "New: only you and admins, until you choose"
                        : `Only roles that name it${t.agents ? ", and Claude can draft" : ""}`
                  }</span></div>
                  <a class="button" href="/admin/roles/type/${t.type}" aria-label="${t.choice === "new" ? "Choose" : "Change"} who can work with ${typeName(t.type).toLowerCase()}">${t.choice === "new" ? "Choose" : "Change"}</a>
                </li>`,
              )}</ul>
            </details>
            <ul class="rows"><li><a href="/admin/roles/confirm">
              <span class="grow"><strong>Actions that ask for a passkey</strong><span class="muted">Giving someone access always asks. ${chosen ? `You also chose ${countOf(chosen, "action")}.` : "You can add others, such as publishing pages."}</span></span></a></li></ul>
          </section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // Making or changing one role. Each kind of content reads as a sentence: "Posts: write and
  // publish, everyone's".
  function rolePage(c: Context, editing?: ReturnType<typeof broker.customRoles>[number]) {
    const types = roleTypes();
    const from = c.req.query("from") ?? "";
    const copied = broker.customRoles(me()).find((r) => r.id === from);
    const starts = ["viewer", "contributor", "author", "editor"] as const;
    const builtIn = starts.find((r) => r === from);
    const perms =
      editing?.permissions ?? copied?.permissions ?? (builtIn ? rolePermissions[builtIn] : []);
    const rulesOf = (t: string) => (editing?.rules ?? []).filter((r) => r.type === t);
    const holders = editing ? broker.people(me()).filter((p) => p.roles.includes(editing.id)) : [];
    const groups = editing ? broker.groups(me()).filter((g) => g.roles.includes(editing.id)) : [];
    return page(
      c,
      editing ? editing.name : "Make a role",
      html`<p class="crumb"><a href="/admin/roles">← Roles</a></p>
        <div class="page-head"><div><h1>${editing ? editing.name : "Make a role"}</h1>
          ${editing?.people ? html`<p class="lede">${countOf(editing.people, "person has", "people have")} this role. Changes apply to them straight away.</p>` : ""}</div>
          ${editing ? html`<a class="button" href="${addressOf(`role:${editing.id}`)}">Check access</a>` : ""}</div>
        ${
          editing
            ? ""
            : html`<nav class="start-from" aria-label="Start from"><span>Start from</span>
                <a href="/admin/roles?new" ${builtIn || copied ? "" : html`aria-current="true"`}>Nothing</a>
                ${starts.map((r) => html`<a href="/admin/roles?new&from=${r}" ${from === r ? html`aria-current="true"` : ""}>${label(r)}</a>`)}
                ${broker.customRoles(me()).map((r) => html`<a href="/admin/roles?new&from=${encodeURIComponent(r.id)}" ${from === r.id ? html`aria-current="true"` : ""}>${r.name}</a>`)}</nav>`
        }
        <form method="post" action="/admin/roles/save" class="card role-form" id="role-form">
          ${/* Pressing Enter uses a form's first button, which should save, not open a kind of content. */ ""}
          <button class="sr-only" tabindex="-1" aria-hidden="true">Save</button>
          ${hidden(c)}
          ${editing ? html`<input type="hidden" name="id" value="${editing.id}" />` : ""}
          <div class="filters">
            <label>Name <input name="name" required maxlength="60" value="${editing?.name ?? ""}" placeholder="Book editor" /></label>
            <label class="grow">What it's for <input name="description" maxlength="200" value="${editing?.description ?? ""}" placeholder="Writes and publishes books" /></label>
          </div>
          <h2>What they can do</h2>
          <p class="muted steps-help">Most choices cover <strong>every field, with no conditions</strong>. To be selective, such as changing a post's categories but not its body, pick <strong>Only some items or fields</strong>.</p>
          <div class="steps">${types.map(([t, name]) => {
            const base = stepOf(perms, t);
            const rules = rulesOf(t);
            const step = base.step === "none" && rules.length ? "some" : base.step;
            const option = ([v, text]: readonly [string, string]) =>
              html`<option value="${v}" ${v === step ? "selected" : ""}>${text}</option>`;
            return html`<fieldset class="step"><legend>${name}</legend>
              <select name="step_${t}" aria-label="${name}: what they can do">
                ${option(steps[0])}
                <optgroup label="Selective">${option(["some", "Only some items or fields…"])}</optgroup>
                <optgroup label="Every field, no conditions">${steps.slice(1).map(option)}${option(["custom", "Set each one myself"])}</optgroup></select>
              <select name="reach_${t}" class="whose" aria-label="${name}: whose">
                <option value="own" ${base.reach === "own" ? "selected" : ""}>Only their own, every field</option>
                <option value="shared" ${base.reach === "shared" ? "selected" : ""}>Own and shared, every field</option>
                <option value="all" ${base.reach === "all" ? "selected" : ""}>Everyone’s, every field</option></select>
              <div class="each">${verbs.map(
                ([v, l]) =>
                  html`<label>${l} <select name="p_${v}_${t}">${levels.map(
                    ([value, text]) =>
                      html`<option value="${value}" ${levelOf(perms, v, t) === value ? "selected" : ""}>${text}</option>`,
                  )}</select></label>`,
              )}</div>
              <div class="selective ${rules.length ? "has-rules" : ""}">
                ${rules.length ? html`<input type="hidden" name="had_${t}" value="1" /><p class="muted plus">Plus, only some items or fields:</p>` : html`<p class="muted">Next, choose which ${name.toLowerCase()} and which fields. Everything else stays closed.</p>`}
                ${rules.map((r) => html`<div class="one-rule"><span>${describeRule(r)}</span><button name="then" value="${t} ${ruleMark(r)}" class="small" aria-label="Save and edit: ${describeRule(r)}">Edit</button></div>`)}
                <button name="then" value="${t}" class="small">${rules.length ? "Add another" : "Choose items and fields"}</button>
              </div>
              ${rules.length ? html`<p class="dropped muted">Saving this removes what's open on only some ${name.toLowerCase()}.</p>` : ""}</fieldset>`;
          })}</div>
          <p class="muted">“Shared” means items where someone put them in the <strong>Shared with</strong> field. They can't delete those, only their own.</p>
          <details class="combine"><summary>Combine a choice above with something selective</summary>
            <p class="muted">Such as writing their own posts, and also changing the tags on everyone's. Access adds up, so this opens more and never takes away.</p>
            <div class="filters"><label>Kind of content <select name="combine">${types.map(([t, name]) => html`<option value="${t}" ${t === "post" ? "selected" : ""}>${name}</option>`)}</select></label>
              <button name="then" value="combine">Choose items and fields</button></div>
          </details>
          <fieldset class="checks"><legend>Also</legend>
            ${extras.map(([perm, text]) => html`<label class="inline"><input type="checkbox" name="extra" value="${perm}" ${perms.includes(perm) ? "checked" : ""} /> ${text}</label>`)}
          </fieldset>
          <p class="muted">Everyone with a role can read the published site and see images. Managing people, plugins, themes, settings, backups and Claude stays with you and admins.</p>
          <div class="actions">
            <button class="primary">${editing ? "Save changes" : "Make role"}</button>
            <a class="button quiet" href="/admin/roles">Cancel</a>
          </div>
        </form>
        ${
          editing
            ? html`<section class="card">
                <h2>Who has it</h2>
                ${
                  holders.length || groups.length
                    ? html`<p>${holders.map((p, i) => html`${i ? ", " : ""}<a href="/admin/people/${p.id}">${p.name}</a>`)}${groups.length ? html`${holders.length ? ". " : ""}Given by ${groups.map((g, i) => html`${i ? ", " : ""}<a href="/admin/groups?edit=${encodeURIComponent(g.id)}">${g.name}</a>`)}` : ""}</p>
                      <p class="muted">You can delete this role once nobody has it.</p>`
                    : html`<p class="muted">Nobody yet. Give it to someone on their page under <a href="/admin/people">People</a>.</p>
                      ${button(c, `/admin/roles/delete?id=${encodeURIComponent(editing.id)}`, "Delete role", "danger", `Delete the role ${editing.name}?`)}`
                }
              </section>`
            : ""
        }`,
    );
  }
  const roleAndRule = (roleId: string, n: string | undefined, type: string | undefined) => {
    const role = broker.customRoles(me()).find((r) => r.id === roleId);
    if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id: roleId });
    const index = n ? Number(n) : -1;
    const rule = role.rules[index];
    return { role, index, rule, type: rule?.type ?? type ?? "" };
  };

  // One "Some" rule: which items, only when, and what each field opens to. One row per field, all
  // hidden to start with, so nothing is ever opened by leaving it alone.
  app.get("/admin/roles/some", (c) => {
    try {
      const { role, index, rule, type } = roleAndRule(
        c.req.query("role") ?? "",
        c.req.query("n"),
        c.req.query("type"),
      );
      const def = broker.types[type];
      if (!def || !broker.roleTypes().includes(type)) return c.notFound();
      const name = typeName(type);
      const lower = name.toLowerCase();
      const fields = Object.entries(def.fields);
      const always = new Set([def.title ?? "title", "slug"]);
      const read = rule?.read ?? [];
      const edit = rule?.edit ?? [];
      const every = edit === "all" ? "edit" : read === "all" ? "read" : "";
      const first = new Map<string, Condition>();
      const more: Condition[] = [];
      for (const w of rule?.where ?? [])
        if (first.has(w.field)) more.push(w);
        else first.set(w.field, w);
      const comparable = fields.filter(([, f]) => conditionOps[f.kind]);
      // A wider choice already made for this kind, which a narrower one here wouldn't limit.
      const broad = andList(
        verbs.flatMap(([v, l]) =>
          v !== "readDrafts" && levelOf(role.permissions, v, type) ? [l.toLowerCase()] : [],
        ),
      );
      return page(
        c,
        `What ${role.name} can do with ${lower}`,
        html`<p class="crumb"><a href="/admin/roles?edit=${encodeURIComponent(role.id)}">← ${role.name}</a></p>
          <div class="page-head"><div><h1>What ${role.name} can do with ${lower}</h1>
            <p class="lede">Choose which ${lower} this covers, and which fields people with this role can see or change.</p></div></div>
          ${broad ? html`<p class="notice">${role.name} can already ${broad} with every field. This only adds to that. To limit it, set ${name} to “Only some items or fields” on the <a href="/admin/roles?edit=${encodeURIComponent(role.id)}">role's page</a>.</p>` : ""}
          <form method="post" action="/admin/roles/some" class="some-form with-preview" data-rule-form="/admin/roles/some/preview">
            ${hidden(c)}
            <input type="hidden" name="role" value="${role.id}" /><input type="hidden" name="type" value="${type}" /><input type="hidden" name="next" value="${c.req.query("next") ?? ""}" />
            ${rule ? html`<input type="hidden" name="n" value="${index}" /><input type="hidden" name="was" value="${ruleMark(rule)}" />` : ""}
            <div class="some-parts">
            <section class="card">
              <h2>Which ${lower}</h2>
              <label class="field">Made by <select name="reach">
                <option value="all" ${(rule?.reach ?? "all") === "all" ? "selected" : ""}>Anyone</option>
                <option value="shared" ${rule?.reach === "shared" ? "selected" : ""}>Them, or shared with them</option>
                <option value="own" ${rule?.reach === "own" ? "selected" : ""}>Only them</option>
              </select></label>
              <div class="conditions" data-conditions>
                <h3>Only when</h3>
                <p class="muted">Leave this empty to cover all of them. With more than one, all must be true, before and after a change.</p>
                ${comparable.map(([n, f]) => conditionInput(type, n, f, first.get(n)))}
                ${more.map((w) => html`<label class="inline"><input type="checkbox" name="more" value="${JSON.stringify(w)}" checked /> ${describeCondition(type, w)}</label>`)}
              </div>
            </section>
            <section class="card field-grid">
              <h2>Which fields</h2>
              <fieldset class="checks choices every"><legend class="sr-only">Which fields</legend>
                ${(
                  [
                    ["", "Only the ones I choose", "The rest stay hidden in the admin."],
                    [
                      "read",
                      "See all of them, change the ones I choose",
                      "Covers fields added later, for reading.",
                    ],
                    ["edit", "Change all of them", "Covers fields added later too."],
                  ] as const
                ).map(
                  ([v, text, help]) =>
                    html`<label class="check"><input type="radio" name="every" value="${v}" ${every === v ? "checked" : ""} /> <span><strong>${text}</strong><span class="muted">${help}</span></span></label>`,
                )}
              </fieldset>
              <div class="levels">${fields.map(([n]) => {
                const now =
                  edit !== "all" && edit.includes(n)
                    ? "edit"
                    : always.has(n) || read === "all" || read.includes(n)
                      ? "read"
                      : "";
                return html`<fieldset class="level"><legend>${fieldName(type, n)}</legend><div class="theme-options"><div class="segmented">${(
                  [
                    ["", "Hidden"],
                    ["read", "See"],
                    ["edit", "Change"],
                  ] as const
                ).map(([v, text]) =>
                  v || !always.has(n)
                    ? html`<label class="${v ? "" : "hide-it"}"><input type="radio" name="f_${n}" value="${v}" ${v === now ? "checked" : ""} /><span>${text}</span></label>`
                    : "",
                )}</div></div></fieldset>`;
              })}</div>
            </section>
            <section class="card">
              <h2>They can also</h2>
              <label class="check"><input type="checkbox" name="publish" value="1" ${rule?.publish ? "checked" : ""} /> Publish and unpublish them</label>
              <p class="muted">If someone else's changes to other fields are waiting, they can't publish those.</p>
              <label class="check"><input type="checkbox" name="delete" value="1" ${rule?.delete ? "checked" : ""} /> Move them to the trash</label>
            </section>
            </div>
            <aside class="card can-preview"><h2>In plain words</h2><div data-access-preview aria-live="polite"><p>${describeRule(rule ?? { type, reach: "all", where: [], read: [...always].filter((n) => def.fields[n]), edit: [], publish: false, delete: false })}</p></div>
              <p class="muted">The published site is the same for everyone. This is about the admin.</p></aside>
            <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles?edit=${encodeURIComponent(role.id)}">Cancel</a></div>
          </form>
          ${rule ? html`<div class="remove-rule">${button(c, `/admin/roles/some/remove?role=${encodeURIComponent(role.id)}&n=${index}&was=${ruleMark(rule)}`, "Remove this", "danger", "Remove this? People with the role lose it straight away.")}</div>` : ""}`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // What the choices on the page would open, in words, before they're saved.
  app.post("/admin/roles/some/preview", (c) => {
    const body = formData(c);
    try {
      broker.customRoles(me());
      const type = String(body.type ?? "");
      const def = broker.types[type];
      if (!def || !broker.roleTypes().includes(type)) return c.notFound();
      const rule = ruleFrom(type, def, body);
      return c.html(html`<div data-access-preview><p>${describeRule(rule)}</p></div>`, 200, {
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/some", (c) => {
    const body = formData(c);
    const text = (key: string) =>
      typeof body[key] === "string" ? (body[key] as string) : undefined;
    try {
      const { role, index, rule, type } = roleAndRule(text("role") ?? "", text("n"), text("type"));
      const def = broker.types[type];
      if (!def) return c.notFound();
      if (text("n") !== undefined && (!rule || ruleMark(rule) !== text("was")))
        throw staleRule(role.name);
      const next = ruleFrom(type, def, body);
      const rules = rule
        ? role.rules.map((r, i) => (i === index ? next : r))
        : [...role.rules, next];
      broker.saveRole(me(), { ...role, rules });
      const [following, ...rest] = (text("next") ?? "").split(",").filter((t) => broker.types[t]);
      if (following) return c.redirect(somePage(role.id, { type: following }, rest));
      return c.redirect(`/admin/roles?edit=${encodeURIComponent(role.id)}&done=updated`);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/some/remove", (c) => {
    try {
      const { role, index, rule } = roleAndRule(
        c.req.query("role") ?? "",
        c.req.query("n"),
        undefined,
      );
      if (!rule || ruleMark(rule) !== c.req.query("was")) throw staleRule(role.name);
      broker.saveRole(me(), { ...role, rules: role.rules.filter((_, i) => i !== index) });
      return c.redirect(`/admin/roles?edit=${encodeURIComponent(role.id)}&done=updated`);
    } catch (err) {
      return fail(c, err);
    }
  });

  // Which actions ask for a passkey, beyond the ones that always do.
  app.get("/admin/roles/confirm", (c) => {
    try {
      const actions = new Map(broker.sensitiveActions(me()).map((x) => [x.action, x.asks]));
      const box = (action: string, text: string, where = "") =>
        html`<label class="check"><input type="checkbox" name="ask" value="${action}" ${actions.get(action) ? "checked" : ""} ${where ? html`aria-label="${text} ${where}"` : ""} /> ${text}</label>`;
      const site = [
        ["content:publish:design", "Changing the live design"],
        ["content:publish:site", "Changing the live site settings"],
        ["theme:activate", "Switching the theme"],
      ].filter(([a]) => actions.has(a as string)) as [string, string][];
      const others = [...actions.keys()].filter((a) => {
        const [, verb, type = ""] = a.split(":");
        return (
          verb === "publish" &&
          broker.types[type]?.kind === "singleton" &&
          !site.some(([x]) => x === a)
        );
      });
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
            <tbody>${roleTypes().map(
              ([t, name]) => html`<tr><th scope="row">${name}</th>
                <td>${box(`content:publish:${t}`, "Publishing", name)}</td>
                <td>${box(`content:delete:${t}`, "Deleting", name)}</td></tr>`,
            )}</tbody>
          </table></div>
          <h3>The whole site</h3><div class="checks" role="group" aria-label="The whole site">
            ${site.map(([a, text]) => box(a, text))}
            ${others.map((a) => box(a, `Publishing ${label(a.split(":")[2] ?? "").toLowerCase()}`))}
          </div>
          <p class="muted">Publishing includes unpublishing and scheduling. <strong>Claude and plugins can't do anything ticked here</strong>, even if you let them publish, because nobody is there to confirm. Their work waits as a draft.</p>
          <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
        </form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/roles/confirm", (c) => {
    try {
      broker.setSensitiveActions(me(), [formData(c).ask ?? []].flat().map(String));
      return c.redirect("/admin/roles?done=updated");
    } catch (err) {
      return fail(c, err);
    }
  });

  // Who can work with one kind of content. New ones stay closed until this is answered.
  app.get("/admin/roles/type/:type", (c) => {
    try {
      const now = broker.typeAccess(me()).find((t) => t.type === c.req.param("type"));
      if (!now) return c.notFound();
      const name = typeName(now.type);
      const lower = name.toLowerCase();
      const naming = broker
        .customRoles(me())
        .filter(
          (r) =>
            verbs.some(([v]) => levelOf(r.permissions, v, now.type)) ||
            r.rules.some((x) => x.type === now.type),
        );
      return page(
        c,
        `Who can work with ${lower}?`,
        html`<h1>Who can work with ${lower}?</h1>
        <form method="post" action="/admin/roles/type/${now.type}" class="card type-access">
          ${hidden(c)}
          <label class="choice"><input type="radio" name="choice" value="usual" ${now.choice === "chosen" ? "" : "checked"} />
            <span><strong>The usual roles</strong><span class="muted">Editors work with all ${lower}. Authors write and publish their own. Contributors draft their own, and viewers read drafts. Claude can draft.</span></span></label>
          <label class="choice"><input type="radio" name="choice" value="chosen" ${now.choice === "chosen" ? "checked" : ""} />
            <span><strong>Only roles I choose</strong><span class="muted">You and admins, plus the roles you've made that include ${lower}${naming.length ? `: ${naming.map((r) => r.name).join(", ")}` : ". None do yet"}.</span></span></label>
          <label class="choice extra"><input type="checkbox" name="agents" value="1" ${now.choice === "chosen" && !now.agents ? "" : "checked"} />
            <span><strong>Claude can draft ${lower}</strong><span class="muted">Drafts wait for someone to publish them.</span></span></label>
          <p class="muted">This is about working with ${lower}. Anything published can still be seen by everyone who can see your site.</p>
          <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
        </form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/type/:type", (c) => {
    const body = formData(c);
    try {
      broker.setTypeAccess(
        me(),
        c.req.param("type"),
        body.choice === "chosen" ? "chosen" : "usual",
        body.agents === "1",
      );
      return c.redirect("/admin/roles?done=updated");
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/save", (c) => {
    const body = formData(c);
    const permissions: string[] = [];
    for (const [t] of roleTypes()) {
      const step = body[`step_${t}`];
      const each =
        typeof step === "string" && step !== "custom"
          ? stepReaches(step, String(body[`reach_${t}`] ?? "own"))
          : verbs.map(([v]) => body[`p_${v}_${t}`]);
      for (const [i, [v]] of verbs.entries()) {
        const level = each[i];
        if (level === "all") permissions.push(`content:${v}:${t}`);
        if (level === "own" || level === "shared") permissions.push(`content:${v}:${t}.${level}`);
      }
    }
    for (const extra of [body.extra ?? []].flat()) permissions.push(String(extra));
    try {
      const id = typeof body.id === "string" && body.id ? body.id : undefined;
      // "No access" means none, so what was open on only some items goes too. Only for kinds whose
      // rules were on the page, so one added elsewhere meanwhile isn't removed unseen.
      const rules = broker
        .customRoles(me())
        .find((r) => r.id === id)
        ?.rules.filter((r) => !(body[`had_${r.type}`] && body[`step_${r.type}`] === "none"));
      const saved = broker.saveRole(me(), {
        ...(id ? { id } : {}),
        ...(rules ? { rules } : {}),
        name: String(body.name ?? ""),
        description: String(body.description ?? ""),
        permissions,
      });
      // "Choose items and fields" saves first, so nothing on the page is lost on the way there.
      const now = broker.customRoles(me()).find((r) => r.id === saved)?.rules ?? [];
      const open = roleTypes()
        .map(([t]) => t)
        .filter((t) => body[`step_${t}`] === "some" && !now.some((r) => r.type === t));
      const [asked, mark] = String(body.then ?? "").split(" ");
      const type = asked === "combine" ? String(body.combine ?? "") : asked;
      const go = type || open[0];
      if (!go) return c.redirect("/admin/roles?done=updated");
      const n = mark ? now.findIndex((r) => r.type === go && ruleMark(r) === mark) : -1;
      return c.redirect(
        somePage(
          saved,
          n >= 0 ? { n: String(n) } : { type: go },
          open.filter((t) => t !== go),
        ),
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/delete", (c) => {
    try {
      broker.deleteRole(me(), c.req.query("id") ?? "");
      return c.redirect("/admin/roles?done=removed");
    } catch (err) {
      return fail(c, err);
    }
  });
}
