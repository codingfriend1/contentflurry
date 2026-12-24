import { type CustomField, isContentFlurryError, oneOf } from "@contentflurry/core";
import type { FieldDef } from "@contentflurry/schema";
import { isCollection } from "@contentflurry/schema";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";
import {
  choicesFrom,
  type FieldKind,
  fieldKinds,
  isFieldKind,
  kindOf,
  kindWords,
} from "../../field-kinds.ts";
import { typeWords } from "../../html.ts";
import { countOf } from "../../role-words.ts";
import { formData } from "../../session.ts";
import { changedNotice } from "./change-type.ts";

/** What can be written on the site: types it makes (D-165), and fields it adds (D-163). */
export const typePages = new Hono<AdminEnv>();

const takesFields = (c: Context<AdminEnv>) => {
  const { broker } = c.var;
  return Object.keys(broker.types).filter((type) => broker.fields.takes(type));
};
const hasText = (c: Context<AdminEnv>, type: string) => {
  const { broker } = c.var;
  return Object.values(broker.types[type]?.fields ?? {}).some((f) => f.kind === "richText");
};
const otherwise = (c: Context<AdminEnv>, type: string) => {
  const { broker } = c.var;
  return [
    ...(broker.kinds.canCall(type) ? ["Rename"] : []),
    ...(broker.moving.to(type).length ? ["Move all to another type"] : []),
  ]
    .join(" or ")
    .replace("or Move", "or move");
};
const about = (type: string, name = "") =>
  `type=${encodeURIComponent(type)}${name ? `&name=${encodeURIComponent(name)}` : ""}`;

const address = (c: Context<AdminEnv>, type: string) => {
  const { broker } = c.var;
  return broker.types[type]?.route?.replace(":slug", "…");
};

/** Said after a field's choices became a list of their own (D-187). */
const madeList = (c: Context<AdminEnv>, linked: CustomField, list: string) => {
  const waiting = Number(c.req.query("waiting"));
  return html`<section class="card theme-updated" role="status">
    <h2>“${linked.field.label}” is a list of its own now</h2>
    <p>
      You find it under Content, as <a href="/admin/content/${list}">${typeWords(c.var.broker).plural(list)}</a>. Each has a page
      at <code>${address(c, list)}</code>${linked.type === "posts" ? " that lists its posts" : ""}, and every
      ${typeWords(c.var.broker).singular(linked.type)} still has what was chosen.
    </p>
    ${
      waiting
        ? html`<p>
            ${countOf(waiting, "item")} can't go live yet, because of <a href="/admin/rules">a rule you made</a>.
            You find them there as drafts.
          </p>`
        : ""
    }
    <p>Only the owner and managers can work with them, until you <a href="/admin/roles/type/${list}">choose who else</a>.</p>
  </section>`;
};

/** Said after a type was made. */
const madeType = (c: Context<AdminEnv>, made: string) =>
  html`<section class="card theme-updated" role="status">
    <h2>${typeWords(c.var.broker).plural(made)} are ready</h2>
    <p>
      Each gets a page at <code>${address(c, made)}</code>, with a title, text, excerpt, picture and date. Add
      what else it needs below, and remove what it doesn't. Only the owner and managers can write them, until
      you <a href="/admin/roles/type/${made}">choose who else</a>.
    </p>
    <p><a class="button" href="/admin/new/${made}">Write the first ${typeWords(c.var.broker).singular(made)}</a></p>
  </section>`;

/** Said after a field was saved or removed. */
const saved = (c: Context<AdminEnv>, done: CustomField) => {
  const where = html`${hasText(c, done.type) ? html`, under <strong>Details</strong>` : ""}${done.field.kind === "richText" ? " and next to the text" : ""}`;
  const seen = done.field.sensitive
    ? "It's sensitive, so visitors never see it."
    : html`Visitors see it where your theme shows <code>${done.name}</code>.`;
  return html`<section class="card theme-updated" role="status">
    <h2>“${done.field.label}” is ${done.removed ? "removed" : "saved"}</h2>
    <p>${
      done.removed
        ? "It's out of the editor and off your site. What was written in it is kept, so you can bring it back."
        : html`It's in every ${typeWords(c.var.broker).singular(done.type)}${where}. ${seen}`
    }</p>
  </section>`;
};

typePages.get("/", (c) => {
  const { broker, me, page, button, hidden } = c.var;
  const { plural } = typeWords(broker);
  const all = broker.fields.find(me);
  const done = all.find((f) => `${f.type}/${f.name}` === c.req.query("done"));
  const row = ({ type, name, field }: CustomField, i: number, list: CustomField[]) => {
    const move = (way: "up" | "down", off: boolean) =>
      html`<button name="way" value="${way}" class="quiet" aria-label="Move ${field.label} ${way}" title="Move ${way}" ${off ? "disabled" : ""}>${way === "up" ? "↑" : "↓"}</button>`;
    const where = field.sensitive
      ? html`Sensitive, so it isn't on your site`
      : html`In a theme: <code>${name}</code>`;
    return html`<li>
      <div class="grow">
        <strong>${field.label}</strong><br />
        <span class="muted">${kindWords(field, plural)}. ${where}</span>
      </div>
      <div class="actions">${
        list.length > 1
          ? html`<form method="post" action="/admin/types/move?${about(type, name)}" class="inline">
              ${hidden(c)}${move("up", i === 0)}${move("down", i === list.length - 1)}
            </form>`
          : ""
      }<a class="button small" href="/admin/types/field?${about(type, name)}" aria-label="Change ${field.label}">Change</a>
      </div>
    </li>`;
  };
  const own = broker.kinds.find(me);
  const made = own.find((type) => type === c.req.query("made"));
  const linked = all.find((f) => `${f.type}/${f.name}` === c.req.query("linked"));
  const list =
    linked?.field.kind === "reference" && typeof linked.field.to === "string"
      ? linked.field.to
      : "";
  const card = (type: string) => {
    const shown = all.filter((f) => f.type === type && !f.removed);
    const removed = all.filter((f) => f.type === type && f.removed);
    const first = broker.fields.startedWith(type).map(({ name, label }) => {
      const asks = `Remove “${label}” from every ${typeWords(broker).singular(type)}? What was written in it is kept, and you can bring it back.`;
      return html`<li>
          <div class="grow">
            <strong>${label}</strong><br />
            <span class="muted">Every type you make starts with it. In a theme: <code>${name}</code></span>
          </div>
          <div class="actions">${button(c, `/admin/types/remove?${about(type, name)}`, "Remove", "small", asks)}</div>
        </li>`;
    });
    const words = typeWords(broker).plural(type).toLowerCase();
    const ways = own.includes(type)
      ? html`<div class="actions">
          <span class="muted grow">At <code>${address(c, type)}</code></span>
          <a class="button small quiet" href="/admin/roles/type/${type}" aria-label="Who works with these: ${words}">Who works with these</a>
          <a class="button small quiet" href="/admin/types/change?${about(type)}" aria-label="Rename, move or remove ${words}">Rename, move or remove</a>
        </div>`
      : broker.kinds.canCall(type) || broker.moving.to(type).length
        ? html`<div class="actions">
            <a class="button small quiet" href="/admin/types/change?${about(type)}" aria-label="${otherwise(c, type)}: ${words}">${otherwise(c, type)}</a>
          </div>`
        : "";
    const back = (f: CustomField) =>
      html`<li>
        <div class="grow"><strong>${f.field.label}</strong></div>
        ${button(c, `/admin/types/back?${about(type, f.name)}`, "Bring back", "small")}
      </li>`;
    return html`<section class="card">
      <div class="card-head">
        <h2>${typeWords(broker).plural(type)}</h2>
        <a class="button" href="/admin/types/field?${about(type)}" aria-label="Add a field to ${words}">Add a field</a>
      </div>
      ${first.length || shown.length ? html`<ul class="list">${first}${shown.map(row)}</ul>` : html`<p class="muted">No fields of your own yet.</p>`}
      ${ways}
      ${
        removed.length
          ? html`<details>
              <summary>Removed (${removed.length})</summary>
              <p class="muted">What was written in these is kept.</p>
              <ul class="list">${removed.map(back)}</ul>
            </details>`
          : ""
      }
    </section>`;
  };
  return page(c, {
    title: "Content types",
    lede: "What you can write here. Add fields to any of them, such as a subtitle, or a type of your own, such as books.",
    actions: html`<a class="button primary" href="/admin/types/new">Add a content type</a>`,
    body: html`${linked && list ? madeList(c, linked, list) : ""}${made ? madeType(c, made) : ""}${changedNotice(c)}${done ? saved(c, done) : ""}
      ${takesFields(c).map(card)}
      <p class="muted">Your theme decides where a field shows on the page.
        If it doesn't show yours yet, give Claude the name in <code>code letters</code> and say where you want it.
        To make sure one is always filled in, make a rule under <a href="/admin/rules">Before publishing</a>.</p>`,
  });
});

const newType = (
  c: Context<AdminEnv>,
  name = "",
  several = "",
  problem?: { message: string; fix: string },
  visitors = "yes",
) => {
  const { hidden, page } = c.var;
  return page(c, {
    title: "Add a content type",
    back: ["Content types", "/admin/types"],
    status: problem ? 422 : 200,
    body: html`${problem ? html`<section class="card error" role="alert"><h2>${problem.message}</h2><p>${problem.fix}</p></section>` : ""}
      <section class="card"><form method="post" action="/admin/types/new">${hidden(c)}
        <div class="field">
          <label for="name">What is one of them called?</label>
          <input id="name" name="name" value="${name}" maxlength="40" required placeholder="Book" aria-describedby="name-about" />
          <small id="name-about" class="muted">Such as Book, Recipe or Case study. You add its fields next.</small>
        </div>
        <div class="field">
          <label for="several">What are several of them called?</label>
          <input id="several" name="several" value="${several}" maxlength="40" aria-describedby="several-about" />
          <small id="several-about" class="muted">Leave it empty for the usual word, such as Books. Fill it in for one like Children.</small>
        </div>
        <fieldset class="checks plain"><legend>Can visitors see them once they're published?</legend>
          <label class="check"><input type="radio" name="visitors" value="yes" ${visitors === "yes" ? "checked" : ""} /> Yes, anyone who opens the site</label>
          <label class="check"><input type="radio" name="visitors" value="no" ${visitors === "no" ? "checked" : ""} /> No, only people whose role opens them</label>
        </fieldset>
        <div class="actions"><button class="primary">Add content type</button><a class="button quiet" href="/admin/types">Cancel</a></div>
      </form></section>`,
  });
};
typePages.get("/new", (c) => {
  const { broker, me } = c.var;
  broker.kinds.find(me);
  return newType(c);
});
typePages.post("/new", (c) => {
  const { broker, me } = c.var;
  const form = formData(c);
  const [name, several] = [String(form.name ?? ""), String(form.several ?? "")];
  const visitors = form.visitors === "no" ? "no" : "yes";
  try {
    const made = broker.kinds.create(me, name, several);
    broker.roles.showToVisitors(me, made, visitors === "yes");
    return c.redirect(`/admin/types?made=${made}`, 303);
  } catch (err) {
    if (isContentFlurryError(err, "CF-DOC015")) return newType(c, name, several, err, visitors);
    throw err;
  }
});

/** Turn the choices of a field into content (D-187). */
const ownList = (
  c: Context<AdminEnv>,
  { type, name, field }: CustomField,
  sent: Record<string, unknown>,
) => {
  const { broker, hidden } = c.var;
  const n = field.kind === "choice" ? Object.keys(field.choices).length : 0;
  const fits = broker.linkedChoices.fits(type).filter((to) => to !== "posts" && to !== "pages");
  const into = String(sent.into ?? "new");
  return html`<section class="card"><h2>Make it a list of its own</h2>
    <p>
      Its ${countOf(n, "choice")} ${n === 1 ? "becomes an item" : "become items"} you manage under
      <strong>Content</strong>, the way you manage categories. Each gets a page and room for a description.
      Every ${typeWords(broker).singular(type)} keeps what was chosen. This can't be turned back.
    </p>
    <form method="post" action="/admin/types/link?${about(type, name)}" class="import-type">${hidden(c)}
      ${
        fits.length
          ? html`<div class="field">
              <label for="into">Where they go</label>
              <select id="into" name="into">
                <option value="new" ${into === "new" ? "selected" : ""}>A new content type</option>
                ${fits.map((to) => html`<option value="${to}" ${into === to ? "selected" : ""}>${typeWords(broker).plural(to)}</option>`)}
              </select>
            </div>`
          : ""
      }
      <div class="field ${fits.length ? "kind-name" : ""}"><label for="one">What is one of them called?</label><input id="one" name="one" value="${String(sent.one ?? oneOf(field.label))}" maxlength="40" /></div>
      <div class="actions"><button>Make it a list</button></div>
    </form></section>`;
};

const form = (
  c: Context<AdminEnv>,
  type: string,
  saved: CustomField | undefined,
  sent: Record<string, unknown> = {},
  problem?: { message: string; fix: string },
) => {
  const { broker, button, hidden, page } = c.var;
  const text = (key: string, otherwise = "") =>
    typeof sent[key] === "string" ? String(sent[key]) : otherwise;
  const kind: FieldKind = saved ? kindOf(saved.field) : isFieldKind(sent.kind) ? sent.kind : "text";
  const choices = saved?.field.kind === "choice" ? saved.field.choices : {};
  const links = Object.entries(broker.types).filter(
    ([t, def]) => isCollection(def) && t !== "menus" && !broker.isCollected(t),
  );
  const sensitive = problem ? sent.sensitive : saved?.field.sensitive;
  return page(c, {
    title: saved
      ? saved.field.label
      : `Add a field to ${typeWords(broker).plural(type).toLowerCase()}`,
    back: ["Content types", "/admin/types"],
    status: problem ? 422 : 200,
    body: html`${problem ? html`<section class="card error" role="alert"><h2>${problem.message}</h2><p>${problem.fix}</p></section>` : ""}
      <section class="card"><form method="post" action="/admin/types/field?${about(type, saved?.name)}" class="field-form">${hidden(c)}
        <div class="field"><label for="label">Name</label><input id="label" name="label" value="${text("label", saved?.field.label)}" maxlength="60" required placeholder="In short" /></div>
        ${
          saved
            ? html`<input type="hidden" name="kind" value="${kind}" />
              <p class="muted">${fieldKinds[kind][0]}. The kind can't change, because what's written has to fit it.</p>`
            : html`<fieldset class="field field-kinds"><legend>Kind</legend>${Object.entries(
                fieldKinds,
              ).map(
                ([id, [name, says]]) =>
                  html`<label><input type="radio" name="kind" value="${id}" ${id === kind ? "checked" : ""} /><span><strong>${name}</strong><small class="muted">${says}</small></span></label>`,
              )}</fieldset>`
        }
        ${
          !saved || kind === "choice"
            ? html`<div class="for-choice">
          ${Object.entries(choices).map(([id, words], i) => html`<div class="field"><label for="choice-${i}">Choice ${i + 1}</label><input id="choice-${i}" name="choice:${id}" value="${text(`choice:${id}`, words)}" maxlength="80" /></div>`)}
          <div class="field">
            <label for="choices">${saved ? "More choices" : "Choices"}</label>
            <textarea id="choices" name="choices" rows="4" placeholder="One on each line">${text("choices")}</textarea>
            ${saved ? html`<small class="muted">One on each line. To take a choice away, clear it above.</small>` : ""}
          </div>
        </div>`
            : ""
        }
        ${
          saved
            ? ""
            : html`<div class="field for-reference">
          <label for="to">What it links to</label>
          <select id="to" name="to">
            ${links.map(([t]) => html`<option value="${t}" ${t === text("to", "posts") ? "selected" : ""}>${typeWords(broker).plural(t)}</option>`)}
          </select>
        </div>
        <div class="field for-money">
          <label for="currency">Currency</label>
          <input id="currency" name="currency" value="${text("currency", "USD")}" maxlength="3" size="4" autocapitalize="characters" pattern="[A-Za-z]{3}" aria-describedby="currency-about" />
          <small id="currency-about" class="muted">Three letters, such as USD, EUR or GBP. It can't change later.</small>
        </div>
        <label class="check for-many"><input type="checkbox" name="many" value="1" ${sent.many ? "checked" : ""} /> More than one can be chosen</label>`
        }
        <div class="field">
          <label for="help">Hint <span class="muted">(optional)</span></label>
          <input id="help" name="help" value="${text("help", saved?.field.help)}" maxlength="200" aria-describedby="help-about" />
          <small id="help-about" class="muted">Shown under the field, for whoever writes.</small>
        </div>
        <div class="field">
          <label class="check"><input type="checkbox" name="sensitive" value="1" ${sensitive ? "checked" : ""} aria-describedby="sensitive-about" /> Sensitive</label>
          <small id="sensitive-about" class="muted">
            For something like a phone number. Only people whose role opens the ${typeWords(broker).singular(type)} see it.
            Visitors, your theme and search never get it. Claude, keys and plugins only do when you allow this
            field by name. Without this, what's in the field is public once the ${typeWords(broker).singular(type)} is, like its title.
          </small>
        </div>
        <div class="actions"><button class="primary">${saved ? "Save field" : "Add field"}</button><a class="button quiet" href="/admin/types">Cancel</a></div>
      </form></section>
      ${saved?.field.kind === "choice" ? ownList(c, saved, sent) : ""}
      ${
        saved
          ? html`<section class="card">
              <h2>Remove this field</h2>
              <p class="muted">It leaves the editor and your site. What was written in it is kept, and you can bring it back.</p>
              ${button(c, `/admin/types/remove?${about(type, saved.name)}`, "Remove field", "danger", `Remove “${saved.field.label}” from every ${typeWords(broker).singular(type)}?`)}
            </section>`
          : ""
      }`,
  });
};
const which = (c: Context<AdminEnv>) => {
  const { broker, me } = c.var;
  const type = c.req.query("type") ?? "";
  const name = c.req.query("name") ?? "";
  const saved = broker.fields
    .find(me)
    .find((f) => f.type === type && f.name === name && !f.removed);
  const known = broker.fields.takes(type) && (!name || saved);
  return { type, name, saved, known };
};
typePages.get("/field", (c) => {
  const { type, saved, known } = which(c);
  return known ? form(c, type, saved) : c.notFound();
});
typePages.post("/field", (c) => {
  const { broker, me } = c.var;
  const { type, saved, known } = which(c);
  if (!known) return c.notFound();
  const body = formData(c);
  const label = String(body.label ?? "");
  const help = String(body.help ?? "");
  const lines = String(body.choices ?? "");
  try {
    let name = saved?.name ?? "";
    if (saved) {
      const kept = Object.fromEntries(
        Object.entries(saved.field.kind === "choice" ? saved.field.choices : {}).flatMap(([id]) => {
          const words = String(body[`choice:${id}`] ?? "").trim();
          return words ? [[id, words]] : [];
        }),
      );
      broker.fields.update(me, type, name, {
        label,
        help,
        sensitive: body.sensitive === "1",
        ...(saved.field.kind === "choice" ? { choices: choicesFrom(lines, kept) } : {}),
      });
    } else {
      const made: FieldDef = fieldKinds[isFieldKind(body.kind) ? body.kind : "text"][2]({
        label,
        help,
      });
      if (body.sensitive === "1") made.sensitive = true;
      if (made.kind === "choice") made.choices = choicesFrom(lines);
      if (made.kind === "reference") made.to = String(body.to ?? "");
      if (made.kind === "number" && made.currency)
        made.currency = String(body.currency ?? "")
          .trim()
          .toUpperCase();
      if ((made.kind === "choice" || made.kind === "reference") && body.many === "1")
        made.many = true;
      name = broker.fields.create(me, type, made);
    }
    return c.redirect(`/admin/types?done=${encodeURIComponent(`${type}/${name}`)}`, 303);
  } catch (err) {
    // Stay on the page, with everything as it was typed.
    if (isContentFlurryError(err, "CF-DOC014")) return form(c, type, saved, body, err);
    throw err;
  }
});

typePages.post("/link", (c) => {
  const { broker, me } = c.var;
  const { type, name, saved } = which(c);
  if (!saved) return c.notFound();
  const body = formData(c);
  const into = String(body.into ?? "new");
  try {
    const where = into === "new" ? { add: String(body.one ?? "") } : into;
    const { waiting } = broker.linkedChoices.create(me, type, name, where);
    return c.redirect(
      `/admin/types?linked=${encodeURIComponent(`${type}/${name}`)}${waiting ? `&waiting=${waiting}` : ""}`,
      303,
    );
  } catch (err) {
    if (isContentFlurryError(err, "CF-DOC014") || isContentFlurryError(err, "CF-DOC015"))
      return form(c, type, saved, body, err);
    throw err;
  }
});

const then = (
  path: string,
  run: (
    c: Context<AdminEnv>,
    type: string,
    name: string,
    body: ReturnType<typeof formData>,
  ) => void,
  say = true,
) =>
  typePages.post(path, (c) => {
    const [type, name] = [c.req.query("type") ?? "", c.req.query("name") ?? ""];
    run(c, type, name, formData(c));
    return c.redirect(
      `/admin/types${say ? `?done=${encodeURIComponent(`${type}/${name}`)}` : ""}`,
      303,
    );
  });
then("/remove", (c, type, name) => c.var.broker.fields.remove(c.var.me, type, name));
then("/back", (c, type, name) => c.var.broker.fields.restore(c.var.me, type, name));
then(
  "/move",
  (c, type, name, body) =>
    c.var.broker.fields.move(c.var.me, type, name, body.way === "up" ? "up" : "down"),
  false,
);
