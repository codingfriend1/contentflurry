import { createHash } from "node:crypto";
import {
  type Permission as AnyPermission,
  all,
  areas,
  type Can,
  ContentFlurryError,
  conditionOps,
  conditionsOf,
  confirmMinutes,
  isData,
  keyIdPrefix,
  typeName as label,
  linkOf,
  lockedAsking,
  lockedPermissions,
  type DataPermission as Permission,
  permissionProblem,
  published,
  type SavedRole,
  siteRoles,
  within,
} from "@contentflurry/core";
import { isCollection } from "@contentflurry/schema";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";
import { codeName } from "../../names.ts";
import {
  addressOf,
  areaBoxes,
  boxesIn,
  countOf,
  listOf,
  permissionFrom,
} from "../../role-words.ts";
import { formData } from "../../session.ts";

// Tells one permission from another, so a page left open can't change a different one.
export const markOf = (p: AnyPermission) =>
  createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16);
export const pageOf = (role: string) => `/admin/roles?edit=${encodeURIComponent(role)}`;
const formOf = (role: string, which: Record<string, string> = {}) =>
  `/admin/roles/permission?${new URLSearchParams({ role, ...which })}`;

const canWords: readonly (readonly [Can, string, string])[] = [
  ["see", "See", "What's live, and the drafts too."],
  ["create", "Create", "Start new ones. Which fields can be filled in is up to “Write”."],
  [
    "write",
    "Write",
    "Change them. It waits as a draft until someone publishes it. Includes seeing them.",
  ],
  ["delete", "Delete", "It goes to the trash first."],
  ["share", "Share", "Let someone else on the team work on one."],
];

/** Roles: a list of permissions in plain words. What none of them opens is closed. */
export const rolePages = new Hono<AdminEnv>();

const contentOf = (c: Context<AdminEnv>, p: AnyPermission) => {
  const { broker } = c.var;
  return isData(p) ? p.tables.filter((table) => broker.types[table]) : [];
};
/** A permission with the other tables it's about, which the page it's changed on doesn't show. */
const without = (p: Permission | undefined, out: readonly string[]): Permission[] => {
  const tables = p?.tables.filter((table) => !out.includes(table)) ?? [];
  return p && tables.length ? [{ ...p, tables }] : [];
};
export const savedRole = (c: Context<AdminEnv>, id: string) => {
  const { savedRoles } = c.var;
  const role = savedRoles().find((r) => r.id === id);
  if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id });
  return role;
};

const agentLink = (a: { id: string; name: string }) =>
  a.id.startsWith(keyIdPrefix)
    ? html`<a href="/admin/keys">${a.name}</a> (a key)`
    : html`<a href="/admin/claude">Claude</a>`;

rolePages.get("/", (c) => {
  const { broker, me, page, typeName, roleHelpOf, permissionWords } = c.var;
  const edit = c.req.query("edit");
  if (edit) return rolePage(c, savedRole(c, edit));
  if (c.req.query("new") !== undefined) return newRole(c);
  const closed = broker.roles.unopened(me);
  const chosen = broker.sensitiveActions.list(me).filter((x) => x.asks).length;
  const countKeys = (r: SavedRole) => r.agents.filter((a) => a.id.startsWith(keyIdPrefix)).length;
  const held = (r: SavedRole) =>
    [
      r.agents.some((a) => !a.id.startsWith(keyIdPrefix)) ? "Claude" : "",
      r.people ? countOf(r.people, "person", "people") : "",
      r.teams ? countOf(r.teams, "team") : "",
      countKeys(r) ? countOf(countKeys(r), "key") : "",
    ]
      .filter(Boolean)
      .join(", ") || "Nobody";
  const about = (r: SavedRole) =>
    html`<span class="grow"><strong>${r.name}</strong><span class="muted">${roleHelpOf(r)}</span></span>
      <span class="muted nowrap">${held(r)}</span>`;
  const fixed = [
    ...lockedPermissions.map((l) => ({
      why: l.why,
      words: l.permissions.map(permissionWords).join(" "),
    })),
    ...Object.values(lockedAsking).map((l) => ({ why: l.why, words: "" })),
  ];
  return page(c, {
    title: "Roles",
    lede: "A role says what someone can do. Everything is closed until a role opens it, and someone with several roles has what each of them opens.",
    actions: html`<a class="button primary" href="/admin/roles?new">Make a role</a>`,
    body: html`<section class="card"><ul class="rows"><li><a href="/admin/roles/visitors">
          <span class="grow"><strong>Visitors</strong><span class="muted">Anyone who opens the site, signed in or not. Everyone else sees what they see too.</span></span>
          <span class="muted nowrap">${seenWords(c)}</span></a></li></ul></section>
      <section class="card"><ul class="rows">${broker.roles
        .find(me)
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
                    html`<li>
                      <div class="grow"><strong>${typeName(t)}</strong></div>
                      <a class="button" href="/admin/roles/type/${t}" aria-label="Choose who works with ${typeName(t).toLowerCase()}">Choose who</a></li>`,
                )}</ul></section>`
            : ""
        }
        <section class="card"><h2>The same for everyone</h2>
          <p class="muted">The site sets these, and nobody can change them, the owner included.</p>
          <ul class="list">${fixed.map(
            (f) =>
              html`<li><div class="grow"><strong>${f.why}</strong>${f.words ? html`<span class="muted">${f.words}</span>` : ""}</div></li>`,
          )}</ul></section>
        <section class="card"><h2>The site's own jobs</h2>
          <p class="muted">What the site does by itself goes through roles too. Each job can do only this.</p>
          <ul class="list">${Object.values(siteRoles).map(
            (r) =>
              html`<li><div class="grow"><strong>${r.why}</strong><span class="muted">${r.permissions.map(permissionWords).join(" ")}</span></div></li>`,
          )}</ul></section>
        <section class="card"><ul class="rows"><li><a href="/admin/roles/confirm">
            <span class="grow"><strong>Actions that ask for a passkey</strong><span class="muted">Giving someone access always asks. ${chosen ? `You also chose ${countOf(chosen, "action")}.` : "You can add others, such as publishing pages."}</span></span></a></li>
              </ul>
              </section>`,
  });
});

const nameFields = (role?: SavedRole) => html`<div class="filters">
    <label>Name <input name="name" required maxlength="60" value="${role?.name ?? ""}" placeholder="Book editor" /></label>
    <label class="grow">What it's for <input name="description" maxlength="200" value="${role?.description ?? ""}" placeholder="Writes and publishes books" /></label>
  </div>`;

const newRole = (c: Context<AdminEnv>) => {
  const { page, hidden, savedRoles } = c.var;
  return page(c, {
    title: "Make a role",
    back: ["Roles", "/admin/roles"],
    body: html`<form method="post" action="/admin/roles/save" class="card role-form">
        ${hidden(c)}
        ${nameFields()}
        <label class="field">Start from <select name="from"><option value="">Nothing open</option>${savedRoles().map((r) => html`<option value="${r.id}">${r.name}</option>`)}</select></label>
        <p class="muted">Next, choose what it opens.</p>
        <div class="actions"><button class="primary">Make role</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
      </form>`,
  });
};

function rolePage(c: Context<AdminEnv>, role: SavedRole) {
  const { broker, button, hidden, me, page, permissionWords } = c.var;
  const holders = broker.staff.find(me).filter((p) => p.roles.includes(role.id));
  const teams = broker.teams.find(me).filter((g) => g.roles.includes(role.id));
  const ticked = new Set(boxesIn(role.permissions).map(([id]) => id));
  const abilities = role.permissions.flatMap((p, i) =>
    isData(p) ? [] : [{ i, words: permissionWords(p), mark: markOf(p) }],
  );
  const abilityForm = (which: Record<string, string> = {}) =>
    `/admin/roles/abilities?${new URLSearchParams({ role: role.id, ...which })}`;
  const permissions = role.permissions.flatMap((p, i) => {
    const tables = contentOf(c, p);
    if (!tables.length) return [];
    if (!isData(p)) return [];
    const one = { ...p, tables };
    // Of two that are the same, the second is the one that adds nothing.
    const extra = role.permissions.some(
      (other, j) =>
        j !== i && isData(other) && within(one, other) && (j < i || !within(other, one)),
    );
    return [{ i, words: permissionWords(one), mark: markOf(p), extra }];
  });
  return page(c, {
    title: role.name,
    back: ["Roles", "/admin/roles"],
    lede: role.people
      ? `${countOf(role.people, "person has", "people have")} this role. Changes apply to them straight away.`
      : "",
    actions: html`<a class="button" href="${addressOf(`role:${role.id}`)}">Check access</a>`,
    body: html`<section class="card"><h2>Permissions</h2>
        ${
          permissions.length
            ? html`<ul class="list role-lines">${permissions.map(
                (l) => html`<li>
                  <div class="grow">${l.words}${l.extra ? html` <span class="muted">Another permission already opens all of this.</span>` : ""}</div>
                  <div class="row-actions"><a class="button" href="${formOf(role.id, { n: String(l.i), was: l.mark })}" aria-label="Edit: ${l.words}">Edit</a>
                  ${button(c, `/admin/roles/permission/remove?${new URLSearchParams({ role: role.id, n: String(l.i), was: l.mark })}`, "Remove", "", `Remove this? People with the role lose it straight away. “${l.words}”`)}</div>
                    </li>`,
              )}</ul>`
            : html`<p><strong>No content yet.</strong> <span class="muted">Add a permission for what this role should open.</span></p>`
        }
        <div class="actions"><a class="button" href="${formOf(role.id)}">Add a permission</a></div>
        <p class="muted">Permissions only add to each other. None takes away what another opens.</p>
      </section>
      <section class="card"><h2>What it can do</h2>
        <p class="muted">Things to do that aren't content, each with its limits.</p>
        ${
          abilities.length
            ? html`<ul class="list role-lines">${abilities.map(
                (l) => html`<li>
                  <div class="grow">${l.words}</div>
                  <div class="row-actions"><a class="button" href="${abilityForm({ n: String(l.i), was: l.mark })}" aria-label="Edit: ${l.words}">Edit</a>
                  ${button(c, `/admin/roles/abilities/remove?${new URLSearchParams({ role: role.id, n: String(l.i), was: l.mark })}`, "Remove", "", `Remove this? People with the role lose it straight away. “${l.words}”`)}</div>
                </li>`,
              )}</ul>`
            : html`<p><strong>Nothing yet.</strong></p>`
        }
        <div class="actions"><a class="button" href="${abilityForm()}">Add something it can do</a></div>
      </section>
      <form method="post" action="/admin/roles/save" class="card role-form">
        ${hidden(c)}<input type="hidden" name="id" value="${role.id}" />
        <h2>The rest</h2>
        ${nameFields(role)}
        <fieldset class="checks plain"><legend>It can also</legend>
          ${areaBoxes.map(([id, words]) => html`<label class="check"><input type="checkbox" name="also" value="${id}" ${ticked.has(id) ? "checked" : ""} /> ${words.charAt(0).toUpperCase()}${words.slice(1)}</label>`)}
        </fieldset>
        <p class="muted">People, plugins, settings, backups and raw HTML blocks stay with the owner and managers.</p>
        <div class="actions"><button class="primary">Save changes</button></div>
      </form>
      <section class="card"><h2>Who has it</h2>
        ${role.agents.length ? html`<p>${role.agents.map((a, i) => html`${i ? ", " : ""}${agentLink(a)}`)}</p>` : ""}
        ${
          holders.length || teams.length
            ? html`<p>${holders.map((p, i) => html`${i ? ", " : ""}<a href="/admin/staff/${p.id}">${p.name}</a>`)}${teams.length ? html`${holders.length ? ". " : ""}Given by ${teams.map((g, i) => html`${i ? ", " : ""}<a href="/admin/teams?edit=${encodeURIComponent(codeName(g))}">${g.name}</a>`)}` : ""}</p>
              <p class="muted">You can delete this role once nobody has it.</p>`
            : role.agents.length
              ? ""
              : html`<p class="muted">No person or team. Give it to someone on their page under <a href="/admin/staff">Staff</a>.</p>
              ${button(c, `/admin/roles/delete?id=${encodeURIComponent(role.id)}`, "Delete role", "danger", `Delete the role ${role.name}?`)}`
        }
      </section>`,
  });
}

rolePages.post("/save", (c) => {
  const { broker, me } = c.var;
  const body = formData(c);
  const named = { name: String(body.name ?? ""), description: String(body.description ?? "") };
  if (!body.id) {
    const from = body.from ? savedRole(c, String(body.from)) : undefined;
    const id = broker.roles.create(me, { ...named, permissions: from?.permissions ?? [] }).id;
    return c.redirect(`${pageOf(id)}&done=saved`);
  }
  const role = savedRole(c, String(body.id));
  const now = boxesIn(role.permissions).map(([id]) => id);
  const also = listOf(body.also);
  // The boxes are the parts of the site, so what the role says about content stays as it was.
  const permissions =
    now.join() === also.join()
      ? role.permissions
      : [
          ...role.permissions.flatMap((p): AnyPermission[] =>
            isData(p) ? without(p, Object.keys(areas)) : [p],
          ),
          ...areaBoxes.flatMap(([id, , box]) => (also.includes(id) ? [box] : [])),
        ];
  broker.roles.update(me, role.id, { ...named, permissions });
  return c.redirect("/admin/roles?done=updated");
});

rolePages.post("/delete", (c) => {
  const { broker, me } = c.var;
  broker.roles.remove(me, c.req.query("id") ?? "");
  return c.redirect("/admin/roles?done=removed");
});

/** The role, and the permission in it that a page is about, if it's one that's there. */
const roleAndPermission = (
  c: Context<AdminEnv>,
  id: string | undefined,
  n: string | undefined,
  was: string | undefined,
): { role: SavedRole; index: number; permission: Permission | undefined } => {
  const role = savedRole(c, id ?? "");
  if (!n) return { role, index: -1, permission: undefined };
  const permission = role.permissions[Number(n)];
  // Abilities have a form of their own.
  if (!permission || !isData(permission) || markOf(permission) !== was)
    throw new ContentFlurryError("CF-AUTH004", {
      name: role.name,
      reason: "it was changed on another page; go back to the role and try again",
    });
  return { role, index: Number(n), permission };
};

// One permission. With one kind of content it can also say which items and fields, since those are
// that kind's own.
rolePages.get("/permission", (c) =>
  permissionPage(
    c,
    roleAndPermission(c, c.req.query("role"), c.req.query("n"), c.req.query("was")),
    c.req.query("type"),
  ),
);

/** `sent` is what was chosen when that couldn't be saved, and `wrong` why. */
function permissionPage(
  c: Context<AdminEnv>,
  { role, index, permission }: ReturnType<typeof roleAndPermission>,
  type?: string,
  sent?: Permission,
  wrong?: string,
) {
  const {
    broker,
    conditionInput,
    fieldName,
    hidden,
    me,
    page,
    permissionWords,
    roleTypes,
    typeName,
  } = c.var;
  const from = sent ?? permission;
  const kinds = from ? contentOf(c, from) : [];
  const one = type ?? (kinds.length === 1 ? kinds[0] : undefined);
  const def = one ? broker.types[one] : undefined;
  if (one && (!def || !broker.roles.types().includes(one))) return c.notFound();
  const start: Permission = {
    can: ["see", "create", "write"],
    tables: one ? [one] : [],
    fields: [all],
    whose: "any",
    if: true,
  };
  const now = from ? { ...from, tables: kinds } : start;
  const when = new Map(conditionsOf(now.if, def).map((w) => [w.field, w]));
  const isLive = now.if === true ? undefined : now.if.published;
  const some = now.fields !== undefined && !now.fields.includes(all);
  const fields = Object.entries(def?.fields ?? {});
  const teams = [...Map.groupBy(broker.teams.find(me), (g) => g.kind)];
  const inTeams = typeof now.whose === "object" ? now.whose : undefined;
  const named = (kind: string) => {
    const names = inTeams?.[kind] ?? [];
    return typeof names === "object" && "$in" in names ? names.$in : [names].flat();
  };
  const name = one ? typeName(one) : "";
  const back = pageOf(role.id);
  return page(c, {
    status: wrong ? 422 : 200,
    title: `What ${role.name} opens`,
    heading: permission ? "Change a permission" : "Add a permission",
    back: [role.name, back],
    body: html`${
      wrong
        ? html`<section class="card error" role="alert">
      <h2>This permission isn't saved yet</h2>
      <p>${wrong}</p>
      </section>`
        : ""
    }<form method="post" action="/admin/roles/permission" class="some-form with-preview" data-rule-form="/admin/roles/permission/preview">
          ${hidden(c)}
          <input type="hidden" name="role" value="${role.id}" />
          ${permission ? html`<input type="hidden" name="n" value="${index}" /><input type="hidden" name="was" value="${markOf(permission)}" />` : ""}
          <div class="some-parts">
          <section class="card"><h2>Which content</h2>
            ${
              one
                ? html`<input type="hidden" name="type" value="${one}" /><input type="hidden" name="table" value="${one}" />
                  <p><strong>${name}</strong> ${permission ? "" : html`<a class="button small" href="${formOf(role.id)}">Choose several kinds</a>`}</p>`
                : html`<fieldset class="checks plain kinds">
                  <legend class="sr-only">Kinds of content</legend>${roleTypes().map(([t, words]) => html`<label class="inline"><input type="checkbox" name="table" value="${t}" ${kinds.includes(t) ? "checked" : ""} /> ${words}</label>`)}</fieldset>
                  <p class="muted">For only some items or fields, such as the tags but not the body, start with one kind:</p>
                  <p class="kind-links">${roleTypes().map(([t, words]) => html`<a class="button small" href="${formOf(role.id, { type: t })}">${words}</a> `)}</p>`
            }
          </section>
          <section class="card"><h2>What they can do</h2>
            <fieldset class="checks plain choices"><legend class="sr-only">What they can do</legend>
              ${canWords.map(([word, words, help]) => html`<label class="check"><input type="checkbox" name="can" value="${word}" ${(now.can as readonly Can[]).includes(word) ? "checked" : ""} /> <span><strong>${words}</strong><span class="muted">${help}</span></span></label>`)}
            </fieldset>
          </section>
          <section class="card field-grid"><h2>Which fields</h2>
            <fieldset class="checks plain every"><legend class="sr-only">Which fields</legend>
              <label class="check"><input type="radio" name="every" value="all" ${some ? "" : "checked"} /> <span>Every field, also ones added later${fields.some(([, f]) => f.sensitive) ? html`<span class="muted">For Claude and keys, that leaves out sensitive fields. Tick those by name, or add a second permission for them.</span>` : ""}</span></label>
              <label class="check"><input type="radio" name="every" value="some" ${some ? "checked" : ""} /> Only the ones I tick</label>
            </fieldset>
            ${
              one
                ? html`<fieldset class="checks plain levels">
                  <legend class="sr-only">Fields</legend>${fields.map(([n, f]) => html`<label class="inline"><input type="checkbox" name="field" value="${n}" ${now.fields?.includes(n) ? "checked" : ""} /> ${fieldName(one, n)}${f.sensitive ? html` <span class="muted">(sensitive)</span>` : ""}</label>`)}
                    <p class="muted">The title always shows, to tell items apart.
                      To let them see more than they can change, add a second permission that only sees.</p>
                      </fieldset>`
                : html`<p class="muted levels">To tick fields, start with one kind of content.</p>`
            }
            <div class="choices published"><label class="check"><input type="checkbox" name="published" value="yes" ${now.fields?.includes(published) ? "checked" : ""} /> <span><strong>Published</strong><span class="muted">Put it live, take it down, or schedule it. “Every field” never includes this one, so it's always your choice.</span></span></label></div>
          </section>
          <section class="card"><h2>Whose, and when</h2>
            <div class="whose">
              <label class="field">Whose <select name="whose">
                <option value="any">Anyone's</option>
                <option value="shared" ${now.whose === "shared" ? "selected" : ""}>Their own, and what's shared with them</option>
                <option value="own" ${now.whose === "own" ? "selected" : ""}>Only their own</option>
                ${teams.length ? html`<option value="teams" ${inTeams ? "selected" : ""}>What people in a team made</option>` : ""}
              </select></label>
              <div class="whose-teams">${teams.map(([kind, list]) => html`<label class="field">${kind.charAt(0).toUpperCase()}${kind.slice(1)} <select name="in_${kind}" data-picker multiple>${list.map((g) => html`<option value="${g.name}" ${named(kind).includes(g.name) ? "selected" : ""}>${g.name}</option>`)}</select></label>`)}
                <p class="muted">${teams.length > 1 ? "With more than one kind, whoever made it has to be in each. " : ""}Their own items aren't added by themselves. <a href="/admin/teams">Teams</a></p>
                  </div>
              ${
                teams.length
                  ? ""
                  : html`<p class="muted">To open what one team, region
                or department made, <a href="/admin/teams?new">make a team</a> first.</p>`
              }
            </div>
            <label class="field">Live or not <select name="live">
              <option value="">Both</option>
              <option value="no" ${isLive === false ? "selected" : ""}>Only what isn't live</option>
              <option value="yes" ${isLive === true ? "selected" : ""}>Only what's live</option>
            </select></label>
            ${
              one
                ? html`<div class="conditions" data-conditions>
                    <h3>Only when</h3>
                    <p class="muted">Leave this empty to open all of them. With more than one, all must be true, before and after a change.</p>
                    ${fields.filter(([, f]) => conditionOps[f.kind]).map(([n, f]) => conditionInput(one, n, f, when.get(n)))}
                  </div>`
                : ""
            }
          </section>
          </div>
          <aside class="card can-preview">
            <h2>In plain words</h2>
            <div data-access-preview aria-live="polite">
            <p>${from || one ? permissionWords(now) : "Choose what it opens."}</p>
            </div>
            <p class="muted">The published site is the same for everyone. This is about the admin.</p></aside>
          <div class="actions"><button class="primary">Save</button><a class="button quiet" href="${back}">Cancel</a></div>
        </form>`,
  });
}

const read = (c: Context<AdminEnv>, body: ReturnType<typeof formData>) => {
  const { broker, me } = c.var;
  return permissionFrom(broker.types, broker.teams.find(me), body);
};

// What the choices on the page would open, in words, before they're saved.
rolePages.post("/permission/preview", (c) => {
  const { permissionWords } = c.var;
  const now = read(c, formData(c));
  const ready = contentOf(c, now).length && now.can.length;
  return c.html(
    html`<div data-access-preview><p>${ready ? permissionWords(now) : "Choose what it opens."}</p></div>`,
    200,
    { "Cache-Control": "no-store" },
  );
});

/** Put `next` in the place of a permission, or at the end. What it said about other parts of the site stays. */
const replace = (
  c: Context<AdminEnv>,
  { role, index, permission }: ReturnType<typeof roleAndPermission>,
  next: readonly Permission[],
) => {
  const { broker, me } = c.var;
  const changed = [...next, ...without(permission, Object.keys(broker.types))];
  broker.roles.update(me, role.id, {
    permissions: permission
      ? role.permissions.flatMap((p, i) => (i === index ? changed : [p]))
      : [...role.permissions, ...changed],
  });
};

rolePages.post("/permission", (c) => {
  const { broker, me } = c.var;
  const body = formData(c);
  const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : undefined);
  const found = roleAndPermission(c, text("role"), text("n"), text("was"));
  // The form shows conditions on the item's own fields. One on what it links to, such as `book.open`,
  // and what has to be so about whoever asks, are kept as they were, so saving never opens more.
  const was = found.permission;
  const linked =
    was && was.if !== true && was.tables.join() === listOf(body.table).join()
      ? Object.entries(was.if).filter(([name]) => linkOf(name))
      : [];
  const asked = read(c, body);
  const kept: Permission = linked.length
    ? { ...asked, if: { ...(asked.if === true ? {} : asked.if), ...Object.fromEntries(linked) } }
    : asked;
  // The form doesn't show what has to be so about whoever asks yet, so that's kept too.
  const next: Permission = was?.asker ? { ...kept, asker: was.asker } : kept;
  const wrong = permissionProblem(next, {
    types: broker.types,
    teams: broker.teams.find(me),
    people: { fields: broker.peopleFields },
  });
  if (wrong) {
    return permissionPage(
      c,
      found,
      text("type"),
      next,
      `${wrong[0]?.toUpperCase()}${wrong.slice(1)}.`,
    );
  }
  replace(c, found, [next]);
  return c.redirect(`${pageOf(found.role.id)}&done=updated`);
});

rolePages.post("/permission/remove", (c) => {
  const found = roleAndPermission(c, c.req.query("role"), c.req.query("n"), c.req.query("was"));
  replace(c, found, []);
  return c.redirect(`${pageOf(found.role.id)}&done=updated`);
});

// Who works with one kind of content, such as a new one that no role opens yet.
rolePages.get("/type/:type", (c) => {
  const { broker, page, hidden, typeName, roleTypes, savedRoles, permissionWords } = c.var;
  const type = c.req.param("type");
  if (!broker.roles.types().includes(type)) return c.notFound();
  const name = typeName(type);
  const lower = name.toLowerCase();
  const about = (r: SavedRole) =>
    r.permissions
      .filter((p) => isData(p) && p.tables.includes(type))
      .map((p) => ({ ...p, tables: [type] }));
  return page(c, {
    title: `Who works with ${lower}?`,
    back: ["Roles", "/admin/roles"],
    body: html`<form method="post" action="/admin/roles/type/${type}" class="card">
        ${hidden(c)}
        <h2>The quick way</h2>
        <label class="field">The same people as <select name="like">${roleTypes()
          .filter(([t]) => t !== type)
          .map(
            ([t, words]) =>
              html`<option value="${t}" ${t === "posts" ? "selected" : ""}>${words}</option>`,
          )}</select></label>
        <p class="muted">Every role that opens those opens ${lower} in the same way.</p>
        <button class="primary">Open ${lower} to them</button>
      </form>
      <section class="card"><h2>Role by role</h2>
        <ul class="list role-lines">${savedRoles().map(
          (r) =>
            html`<li><div class="grow"><strong>${r.name}</strong> <span class="muted">${about(r).map(permissionWords).join(" ") || "Closed."}</span></div>
              <a class="button" href="${about(r).length ? pageOf(r.id) : formOf(r.id, { type })}" aria-label="${about(r).length ? "Change" : "Open"} ${lower} for ${r.name}">${about(r).length ? "Change" : "Open"}</a></li>`,
        )}</ul>
        <p class="muted">The owner and managers always can. Anything published can still be seen by everyone who can see your site.</p></section>`,
  });
});

rolePages.post("/type/:type", (c) => {
  const { broker, me } = c.var;
  broker.roles.openLike(me, c.req.param("type"), String(formData(c).like ?? ""));
  return c.redirect("/admin/roles?done=updated");
});

// Which actions ask for a passkey, beyond the ones that always do.
/** What visitors see, in a few words. */
const seenWords = (c: Context<AdminEnv>) => {
  const { broker, me, typeName } = c.var;
  const seen = broker.roles.visitors(me);
  if (seen.everything) return "Everything published";
  if (!seen.types.length) return "Only the site's name and menus";
  return seen.types.length > 3
    ? `${seen.types.length} kinds of content`
    : seen.types.map((t) => typeName(t)).join(", ");
};

rolePages.get("/visitors", (c) => {
  const { broker, me, page, hidden, typeName } = c.var;
  const seen = broker.roles.visitors(me);
  const choice = seen.everything ? "everything" : "some";
  return page(c, {
    title: "Visitors",
    back: ["Roles", "/admin/roles"],
    lede: "Anyone who opens the site, signed in or not. Everyone else, your team and Claude included, can see what they see too.",
    body: html`<form method="post" action="/admin/roles/visitors" class="card">${hidden(c)}
        <fieldset class="checks plain"><legend>What they see once it's published</legend>
          <label class="check"><input type="radio" name="seen" value="everything" ${choice === "everything" ? "checked" : ""} /> Every kind of content, also kinds added later</label>
          <label class="check"><input type="radio" name="seen" value="some" ${choice === "some" ? "checked" : ""} /> Only these</label>
        </fieldset>
        <fieldset class="checks plain"><legend>Kinds of content</legend>
          ${broker.roles
            .published()
            .map(
              (t) =>
                html`<label class="check"><input type="checkbox" name="type" value="${t}" ${seen.types.includes(t) ? "checked" : ""} /> ${typeName(t)}</label>`,
            )}
        </fieldset>
        <p class="muted">Ticks count with “Only these”. A kind they can't see can still be for members or your team, through their roles.
          Visitors always see the site's name, menus, design and images, since every page shows them. Drafts are never for visitors.</p>
        <div class="actions"><button class="primary">Save changes</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
      </form>`,
  });
});

rolePages.post("/visitors", (c) => {
  const { broker, me } = c.var;
  const body = formData(c);
  broker.roles.setVisitors(me, body.seen === "everything" ? "everything" : listOf(body.type));
  return c.redirect("/admin/roles?done=updated");
});

rolePages.get("/confirm", (c) => {
  const { broker, me, page, hidden, roleTypes } = c.var;
  const actions = new Map(
    broker.sensitiveActions.list(me).map((x) => [`${x.verb} ${x.on}`, x.asks]),
  );
  const box = (action: string, text: string, where = "") =>
    actions.has(action)
      ? html`<label class="check"><input type="checkbox" name="ask" value="${action}" ${actions.get(action) ? "checked" : ""} ${where ? html`aria-label="${text} ${where}"` : ""} /> ${text}</label>`
      : "";
  const site: Record<string, string> = {
    "publish design": "Changing the live design",
    "publish branding": "Changing the site's name, logo and other branding",
    "publish themes": "Switching or removing a theme",
  };
  // What there's only one of, such as the menus, is under the whole site.
  const single = (action: string) => !isCollection(broker.types[action.split(" ")[1] ?? ""]);
  return page(c, {
    title: "Actions that ask for a passkey",
    back: ["Roles", "/admin/roles"],
    lede: html`Before these, people touch their passkey again, unless
      they did in the last ${confirmMinutes} minutes. It protects your site if someone gets hold of a browser that's signed in.`,
    body: html`<section class="card">
        <h2>Always</h2>
        <p>Inviting, changing or removing people. Making or changing roles. Changing what Claude can do.
          Approving a plugin or switching its version. Restoring a backup. Downloading or erasing someone's data.</p>
        <p class="muted">These can't be turned off, because someone who stole a signed-in browser would turn them off first.</p>
      </section>
      <form method="post" action="/admin/roles/confirm" class="card">
        ${hidden(c)}
        <h2>Your choices</h2>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Content</th><th colspan="2">Ask before</th></tr></thead>
          <tbody>${roleTypes()
            .filter(([t]) => isCollection(broker.types[t]))
            .map(
              ([t, name]) => html`<tr><th scope="row">${name}</th>
              <td>${box(`publish ${t}`, "Publishing", name)}</td>
              <td>${box(`delete ${t}`, "Deleting", name)}</td></tr>`,
            )}</tbody>
        </table></div>
        <h3>The whole site</h3><div class="checks" role="group" aria-label="The whole site">
          ${[...actions.keys()].filter(single).map((a) => box(a, site[a] ?? `Publishing ${label(a.split(" ")[1] ?? "").toLowerCase()}`))}
        </div>
        <p class="muted">Publishing includes unpublishing and scheduling. <strong>Claude and plugins can't do
          anything ticked here</strong>, even if a role lets them publish, because nobody is there to confirm. Their work waits as a draft.</p>
        <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
      </form>`,
  });
});
rolePages.post("/confirm", (c) => {
  const { broker, me } = c.var;
  broker.sensitiveActions.set(me, listOf(formData(c).ask));
  return c.redirect("/admin/roles?done=updated");
});
