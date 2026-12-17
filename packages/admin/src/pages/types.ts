import { type CustomField, isContentFlurryError, typeNames as plural } from "@contentflurry/core";
import type { FieldDef } from "@contentflurry/schema";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import {
  choicesFrom,
  type FieldKind,
  fieldKinds,
  isFieldKind,
  kindOf,
  kindWords,
} from "../field-kinds.ts";
import { singular } from "../html.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

/** What can be written on the site: types it makes (D-165), and fields it adds (D-163). */
export function typeRoutes(app: Hono, admin: Admin): void {
  const { broker, me, page, button, hidden } = admin;

  const takesFields = () => Object.keys(broker.types).filter((type) => broker.takesFields(type));
  const about = (type: string, name = "") =>
    `type=${encodeURIComponent(type)}${name ? `&name=${encodeURIComponent(name)}` : ""}`;

  app.get("/admin/types", (c) => {
    const all = broker.customFields(me());
    const done = all.find((f) => `${f.type}/${f.name}` === c.req.query("done"));
    const row = ({ type, name, field }: CustomField, i: number, list: CustomField[]) => {
      const move = (way: "up" | "down", off: boolean) =>
        html`<button name="way" value="${way}" class="quiet" aria-label="Move ${field.label} ${way}" title="Move ${way}" ${off ? "disabled" : ""}>${way === "up" ? "↑" : "↓"}</button>`;
      return html`<li><div class="grow"><strong>${field.label}</strong><br /><span class="muted">${kindWords(field)}. In a theme: <code>${name}</code></span></div>
        <div class="actions">${
          list.length > 1
            ? html`<form method="post" action="/admin/types/move?${about(type, name)}" class="inline">${hidden(c)}${move("up", i === 0)}${move("down", i === list.length - 1)}</form>`
            : ""
        }<a class="button small" href="/admin/types/field?${about(type, name)}" aria-label="Change ${field.label}">Change</a></div></li>`;
    };
    const own = broker.customTypes(me());
    const made = own.find((type) => type === c.req.query("made"));
    const address = (type: string) => broker.types[type]?.route?.replace(":slug", "…");
    const card = (type: string) => {
      const shown = all.filter((f) => f.type === type && !f.removed);
      const removed = all.filter((f) => f.type === type && f.removed);
      return html`<section class="card"><div class="card-head"><h2>${plural(type)}</h2><a class="button" href="/admin/types/field?${about(type)}" aria-label="Add a field to ${plural(type).toLowerCase()}">Add a field</a></div>
        ${shown.length ? html`<ul class="list">${shown.map(row)}</ul>` : html`<p class="muted">No fields of your own yet.</p>`}
        ${own.includes(type) ? html`<div class="actions"><span class="muted grow">At <code>${address(type)}</code></span><a class="button small quiet" href="/admin/roles/type/${type}" aria-label="Choose who works with ${plural(type).toLowerCase()}">Who works with these</a>${button(c, `/admin/types/remove-type?${about(type)}`, "Remove", "small danger", `Remove “${plural(type)}” and its fields? This can't be undone.`)}</div>` : ""}
        ${
          removed.length
            ? html`<details><summary>Removed (${removed.length})</summary><p class="muted">What was written in these is kept.</p><ul class="list">${removed.map(
                (f) =>
                  html`<li><div class="grow"><strong>${f.field.label}</strong></div>${button(c, `/admin/types/back?${about(type, f.name)}`, "Bring back", "small")}</li>`,
              )}</ul></details>`
            : ""
        }</section>`;
    };
    return page(c, {
      title: "Content types",
      lede: "What you can write here. Add fields to any of them, such as a subtitle, or a type of your own, such as books.",
      actions: html`<a class="button primary" href="/admin/types/new">Add a content type</a>`,
      body: html`${
        made
          ? html`<section class="card theme-updated" role="status"><h2>${plural(made)} are ready</h2><p>Each gets a page at <code>${address(made)}</code>, with a title, text, excerpt, picture and date. Add what else it needs below. Only the owner and managers can write them, until you <a href="/admin/roles/type/${made}">choose who else</a>.</p><p><a class="button" href="/admin/new/${made}">Write the first ${singular(made)}</a></p></section>`
          : ""
      }${
        done
          ? html`<section class="card theme-updated" role="status"><h2>${done.removed ? `“${done.field.label}” is removed` : `“${done.field.label}” is saved`}</h2><p>${
              done.removed
                ? "It's out of the editor and off your site. What was written in it is kept, so you can bring it back."
                : html`It's in every ${singular(done.type)}, under <strong>Details</strong>${done.field.kind === "richText" ? " and next to the text" : ""}. Visitors see it where your theme shows <code>${done.name}</code>.`
            }</p></section>`
          : ""
      }
        ${takesFields().map(card)}
        <p class="muted">Your theme decides where a field shows on the page. If it doesn't show yours yet, give Claude the name in <code>code letters</code> and say where you want it. To make sure one is always filled in, make a rule under <a href="/admin/rules">Before publishing</a>.</p>`,
    });
  });

  const newType = (c: Context, name = "", problem?: { message: string; fix: string }) =>
    page(c, {
      title: "Add a content type",
      back: ["Content types", "/admin/types"],
      status: problem ? 422 : 200,
      body: html`${problem ? html`<section class="card error" role="alert"><h2>${problem.message}</h2><p>${problem.fix}</p></section>` : ""}
        <section class="card"><form method="post" action="/admin/types/new">${hidden(c)}
          <div class="field"><label for="name">What is one of them called?</label><input id="name" name="name" value="${name}" maxlength="40" required placeholder="Book" aria-describedby="name-about" /><small id="name-about" class="muted">Such as Book, Recipe or Case study. It can't change later. You add its fields next.</small></div>
          <div class="actions"><button class="primary">Add content type</button><a class="button quiet" href="/admin/types">Cancel</a></div>
        </form></section>`,
    });
  app.get("/admin/types/new", (c) => {
    broker.customTypes(me());
    return newType(c);
  });
  app.post("/admin/types/new", (c) => {
    const name = String(formData(c).name ?? "");
    try {
      return c.redirect(`/admin/types?made=${broker.addType(me(), name)}`, 303);
    } catch (err) {
      if (isContentFlurryError(err, "CF-DOC015")) return newType(c, name, err);
      throw err;
    }
  });
  app.post("/admin/types/remove-type", (c) => {
    broker.removeType(me(), c.req.query("type") ?? "");
    return c.redirect("/admin/types", 303);
  });

  const form = (
    c: Context,
    type: string,
    saved: CustomField | undefined,
    sent: Record<string, unknown> = {},
    problem?: { message: string; fix: string },
  ) => {
    const text = (key: string, otherwise = "") =>
      typeof sent[key] === "string" ? String(sent[key]) : otherwise;
    const kind: FieldKind = saved
      ? kindOf(saved.field)
      : isFieldKind(sent.kind)
        ? sent.kind
        : "text";
    const choices = saved?.field.kind === "choice" ? saved.field.choices : {};
    const links = Object.entries(broker.types).filter(
      ([t, def]) => def.kind === "collection" && t !== "navigation" && !broker.isCollected(t),
    );
    return page(c, {
      title: saved ? saved.field.label : `Add a field to ${plural(type).toLowerCase()}`,
      back: ["Content types", "/admin/types"],
      status: problem ? 422 : 200,
      body: html`${problem ? html`<section class="card error" role="alert"><h2>${problem.message}</h2><p>${problem.fix}</p></section>` : ""}
        <section class="card"><form method="post" action="/admin/types/field?${about(type, saved?.name)}" class="field-form">${hidden(c)}
          <div class="field"><label for="label">Name</label><input id="label" name="label" value="${text("label", saved?.field.label)}" maxlength="60" required placeholder="In short" /></div>
          ${
            saved
              ? html`<input type="hidden" name="kind" value="${kind}" /><p class="muted">${fieldKinds[kind][0]}. The kind can't change, because what's written has to fit it.</p>`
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
            <div class="field"><label for="choices">${saved ? "More choices" : "Choices"}</label><textarea id="choices" name="choices" rows="4" placeholder="One on each line">${text("choices")}</textarea>${saved ? html`<small class="muted">One on each line. To take a choice away, clear it above.</small>` : ""}</div></div>`
              : ""
          }
          ${
            saved
              ? ""
              : html`<div class="field for-reference"><label for="to">What it links to</label><select id="to" name="to">${links.map(([t]) => html`<option value="${t}" ${t === text("to", "post") ? "selected" : ""}>${plural(t)}</option>`)}</select></div>
          <label class="check for-many"><input type="checkbox" name="many" value="1" ${sent.many ? "checked" : ""} /> More than one can be chosen</label>`
          }
          <div class="field"><label for="help">Hint <span class="muted">(optional)</span></label><input id="help" name="help" value="${text("help", saved?.field.help)}" maxlength="200" aria-describedby="help-about" /><small id="help-about" class="muted">Shown under the field, for whoever writes.</small></div>
          <p class="muted">What's in a field is public once the ${singular(type)} is, like its title.</p>
          <div class="actions"><button class="primary">${saved ? "Save field" : "Add field"}</button><a class="button quiet" href="/admin/types">Cancel</a></div>
        </form></section>
        ${saved ? html`<section class="card"><h2>Remove this field</h2><p class="muted">It leaves the editor and your site. What was written in it is kept, and you can bring it back.</p>${button(c, `/admin/types/remove?${about(type, saved.name)}`, "Remove field", "danger", `Remove “${saved.field.label}” from every ${singular(type)}?`)}</section>` : ""}`,
    });
  };
  const which = (c: Context) => {
    const type = c.req.query("type") ?? "";
    const name = c.req.query("name") ?? "";
    const saved = broker
      .customFields(me())
      .find((f) => f.type === type && f.name === name && !f.removed);
    const known = broker.takesFields(type) && (!name || saved);
    return { type, name, saved, known };
  };
  app.get("/admin/types/field", (c) => {
    const { type, saved, known } = which(c);
    return known ? form(c, type, saved) : c.notFound();
  });
  app.post("/admin/types/field", (c) => {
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
          Object.entries(saved.field.kind === "choice" ? saved.field.choices : {}).flatMap(
            ([id]) => {
              const words = String(body[`choice:${id}`] ?? "").trim();
              return words ? [[id, words]] : [];
            },
          ),
        );
        broker.changeField(me(), type, name, {
          label,
          help,
          ...(saved.field.kind === "choice" ? { choices: choicesFrom(lines, kept) } : {}),
        });
      } else {
        const made: FieldDef = fieldKinds[isFieldKind(body.kind) ? body.kind : "text"][2]({
          label,
          help,
        });
        if (made.kind === "choice") made.choices = choicesFrom(lines);
        if (made.kind === "reference") made.to = String(body.to ?? "");
        if ((made.kind === "choice" || made.kind === "reference") && body.many === "1")
          made.many = true;
        name = broker.addField(me(), type, made);
      }
      return c.redirect(`/admin/types?done=${encodeURIComponent(`${type}/${name}`)}`, 303);
    } catch (err) {
      // Stay on the page, with everything as it was typed.
      if (isContentFlurryError(err, "CF-DOC014")) return form(c, type, saved, body, err);
      throw err;
    }
  });

  const then = (
    path: string,
    run: (type: string, name: string, body: ReturnType<typeof formData>) => void,
    say = true,
  ) =>
    app.post(path, (c) => {
      const [type, name] = [c.req.query("type") ?? "", c.req.query("name") ?? ""];
      run(type, name, formData(c));
      return c.redirect(
        `/admin/types${say ? `?done=${encodeURIComponent(`${type}/${name}`)}` : ""}`,
        303,
      );
    });
  then("/admin/types/remove", (type, name) => broker.removeField(me(), type, name));
  then("/admin/types/back", (type, name) => broker.bringBackField(me(), type, name));
  then(
    "/admin/types/move",
    (type, name, body) => broker.moveField(me(), type, name, body.way === "up" ? "up" : "down"),
    false,
  );
}
