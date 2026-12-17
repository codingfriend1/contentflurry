import {
  type CustomField,
  isContentFlurryError,
  typeNames as plural,
  typesWithFields,
} from "@contentflurry/core";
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

/** Fields the site adds to its posts and pages (D-163). */
export function fieldRoutes(app: Hono, admin: Admin): void {
  const { broker, me, page, button, hidden } = admin;

  const about = (type: string, name = "") =>
    `type=${encodeURIComponent(type)}${name ? `&name=${encodeURIComponent(name)}` : ""}`;

  app.get("/admin/fields", (c) => {
    const all = broker.customFields(me());
    const done = all.find((f) => `${f.type}/${f.name}` === c.req.query("done"));
    const row = ({ type, name, field }: CustomField, i: number, list: CustomField[]) => {
      const move = (way: "up" | "down", off: boolean) =>
        html`<button name="way" value="${way}" class="quiet" aria-label="Move ${field.label} ${way}" title="Move ${way}" ${off ? "disabled" : ""}>${way === "up" ? "↑" : "↓"}</button>`;
      return html`<li><div class="grow"><strong>${field.label}</strong><br /><span class="muted">${kindWords(field)}. In a theme: <code>${name}</code></span></div>
        <div class="actions">${
          list.length > 1
            ? html`<form method="post" action="/admin/fields/move?${about(type, name)}" class="inline">${hidden(c)}${move("up", i === 0)}${move("down", i === list.length - 1)}</form>`
            : ""
        }<a class="button small" href="/admin/fields/one?${about(type, name)}" aria-label="Change ${field.label}">Change</a></div></li>`;
    };
    const card = (type: string) => {
      const shown = all.filter((f) => f.type === type && !f.removed);
      const removed = all.filter((f) => f.type === type && f.removed);
      return html`<section class="card"><div class="card-head"><h2>${plural(type)}</h2><a class="button" href="/admin/fields/one?${about(type)}" aria-label="Add a field to ${plural(type).toLowerCase()}">Add a field</a></div>
        ${shown.length ? html`<ul class="list">${shown.map(row)}</ul>` : html`<p class="muted">No fields of your own yet.</p>`}
        ${
          removed.length
            ? html`<details><summary>Removed (${removed.length})</summary><p class="muted">What was written in these is kept.</p><ul class="list">${removed.map(
                (f) =>
                  html`<li><div class="grow"><strong>${f.field.label}</strong></div>${button(c, `/admin/fields/back?${about(type, f.name)}`, "Bring back", "small")}</li>`,
              )}</ul></details>`
            : ""
        }</section>`;
    };
    return page(c, {
      title: "Fields",
      lede: "Add your own fields to posts and pages, such as a subtitle or an event date.",
      body: html`${
        done
          ? html`<section class="card theme-updated" role="status"><h2>${done.removed ? `“${done.field.label}” is removed` : `“${done.field.label}” is saved`}</h2><p>${
              done.removed
                ? "It's out of the editor and off your site. What was written in it is kept, so you can bring it back."
                : html`It's in every ${singular(done.type)}, under <strong>Details</strong>${done.field.kind === "richText" ? " and next to the text" : ""}. Visitors see it where your theme shows <code>${done.name}</code>.`
            }</p></section>`
          : ""
      }
        ${typesWithFields.map(card)}
        <p class="muted">Your theme decides where a field shows on the page. If it doesn't show yours yet, give Claude the name in <code>code letters</code> and say where you want it. To make sure one is always filled in, make a rule under <a href="/admin/rules">Before publishing</a>.</p>`,
    });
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
      back: ["Fields", "/admin/fields"],
      status: problem ? 422 : 200,
      body: html`${problem ? html`<section class="card error" role="alert"><h2>${problem.message}</h2><p>${problem.fix}</p></section>` : ""}
        <section class="card"><form method="post" action="/admin/fields/one?${about(type, saved?.name)}" class="field-form">${hidden(c)}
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
          <div class="actions"><button class="primary">${saved ? "Save field" : "Add field"}</button><a class="button quiet" href="/admin/fields">Cancel</a></div>
        </form></section>
        ${saved ? html`<section class="card"><h2>Remove this field</h2><p class="muted">It leaves the editor and your site. What was written in it is kept, and you can bring it back.</p>${button(c, `/admin/fields/remove?${about(type, saved.name)}`, "Remove field", "danger", `Remove “${saved.field.label}” from every ${singular(type)}?`)}</section>` : ""}`,
    });
  };
  const which = (c: Context) => {
    const type = c.req.query("type") ?? "";
    const name = c.req.query("name") ?? "";
    const saved = broker
      .customFields(me())
      .find((f) => f.type === type && f.name === name && !f.removed);
    const known = (typesWithFields as readonly string[]).includes(type) && (!name || saved);
    return { type, name, saved, known };
  };
  app.get("/admin/fields/one", (c) => {
    const { type, saved, known } = which(c);
    return known ? form(c, type, saved) : c.notFound();
  });
  app.post("/admin/fields/one", (c) => {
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
      return c.redirect(`/admin/fields?done=${encodeURIComponent(`${type}/${name}`)}`, 303);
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
        `/admin/fields${say ? `?done=${encodeURIComponent(`${type}/${name}`)}` : ""}`,
        303,
      );
    });
  then("/admin/fields/remove", (type, name) => broker.removeField(me(), type, name));
  then("/admin/fields/back", (type, name) => broker.bringBackField(me(), type, name));
  then(
    "/admin/fields/move",
    (type, name, body) => broker.moveField(me(), type, name, body.way === "up" ? "up" : "down"),
    false,
  );
}
