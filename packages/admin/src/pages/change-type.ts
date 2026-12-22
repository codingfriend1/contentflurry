import { isContentFlurryError, type Place, severalOf, wordsFor } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import type { Html } from "../html.ts";
import { typeWords } from "../html.ts";
import { countOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";
import { alike } from "./import-types.ts";

type Problem = { message: string; fix: string };

/**
 * Renaming a content type, moving everything in it to another one, and removing it (D-190). Returns
 * what the Content types page says once that's done.
 */
export function changeTypeRoutes(app: Hono, admin: Admin): (c: Context) => Html | "" {
  const { broker, me, page, hidden } = admin;
  const { plural } = typeWords(broker);
  const many = (type: string) => plural(type).toLowerCase();
  const at = (type: string) => broker.types[type]?.route?.replace(":slug", "…");
  const query = (values: Record<string, string>) => new URLSearchParams(values).toString();
  const wrong = (problem?: Problem) =>
    problem
      ? html`<section class="card error" role="alert"><h2>${problem.message}</h2><p>${problem.fix}</p></section>`
      : "";
  /** Show the form again, with what was filled in, when the broker says no. */
  const orAgain = (
    run: () => Response,
    again: (problem: Problem) => Response | Promise<Response>,
  ) => {
    try {
      return run();
    } catch (err) {
      if (isContentFlurryError(err, "CF-DOC014") || isContentFlurryError(err, "CF-DOC015"))
        return again(err);
      throw err;
    }
  };

  const change = (
    c: Context,
    type: string,
    problem?: Problem,
    sent?: { one: string; many: string },
  ) => {
    const own = broker.kinds.find(me()).includes(type);
    const places = broker.moving.to(type);
    const calls = broker.kinds.canCall(type);
    if (!own && !calls && !places.length) return c.notFound();
    // A plugin's books are what books most often go to.
    const likely = alike(places, type);
    const now = broker.kinds.called(type);
    const first = wordsFor(type, broker.types[type]);
    const inside = own ? broker.kinds.contents(me(), type) : null;
    return page(c, {
      title: plural(type),
      back: ["Content types", "/admin/types"],
      status: problem ? 422 : 200,
      body: html`${wrong(problem)}
        ${
          own
            ? html`<section class="card"><h2>Rename</h2><form method="post" action="/admin/types/rename?${query({ type })}">${hidden(c)}
          <div class="field"><label for="name">What is one of them called?</label><input id="name" name="name" value="${sent?.one ?? now.one}" maxlength="40" required aria-describedby="name-about" /></div>
          <div class="field"><label for="several">Several of them, if it isn't ${severalOf(now.one).toLowerCase()}</label><input id="several" name="several" value="${sent?.many ?? (now.many === severalOf(now.one) ? "" : now.many)}" maxlength="40" aria-describedby="name-about" /><small id="name-about" class="muted">Their pages stay at <code>${at(type)}</code>, until you change that under <a href="/admin/addresses">Addresses</a>. If your theme or an app uses the name <code>${type}</code>, change it there too.</small></div>
          <div class="actions"><button class="primary">Rename</button></div></form></section>`
            : ""
        }
        ${
          calls
            ? html`<section class="card"><h2>What you call them</h2><form method="post" action="/admin/types/call?${query({ type })}">${hidden(c)}
          <div class="field"><label for="one">One of them</label><input id="one" name="one" value="${sent?.one ?? now.one}" maxlength="40" required aria-describedby="called-about" /></div>
          <div class="field"><label for="many">Several of them</label><input id="many" name="many" value="${sent?.many ?? now.many}" maxlength="40" required aria-describedby="called-about" /></div>
          <p id="called-about" class="muted">Everyone who works here sees these words.
            Addresses stay as they are, and in a theme it's still <code>${type}</code>.</p>
          <div class="actions"><button class="primary">Rename</button>${now.many === first.many ? "" : html`<button class="quiet" name="first" value="1" formnovalidate>Call them ${first.many.toLowerCase()} again</button>`}</div>
            </form>
            </section>`
            : ""
        }
        ${
          places.length
            ? html`<section class="card">
              <h2>Move everything to another type</h2>
              <p>Their drafts, history and comments come along, and old addresses redirect. Next, you choose where each field goes.</p>
          <form method="get" action="/admin/types/move-items"><input type="hidden" name="type" value="${type}" />
          <div class="field"><label for="to">Move them to</label><select id="to" name="to">${places.map((to) => html`<option value="${to}" ${to === likely ? "selected" : ""}>${plural(to)}</option>`)}</select></div>
          <div class="actions"><button>Choose the fields</button></div></form></section>`
            : ""
        }
        ${
          inside
            ? html`<section class="card"><h2>Remove</h2><form method="post" action="/admin/types/remove-type?${query({ type })}">${hidden(c)}
          ${
            inside.items
              ? html`<p>This deletes <strong>${countOf(inside.items, "item")}</strong> for good${inside.live || inside.trashed ? ` (${[inside.live ? `${inside.live} live` : "", inside.trashed ? `${inside.trashed} in the trash` : ""].filter(Boolean).join(", ")})` : ""}, with their history and comments. The site is backed up first, and only bringing back that whole backup can undo it.</p>`
              : html`<p>There's nothing in it. Its fields go too, and this can't be undone.</p>`
          }
          ${
            inside.linkedFrom.length
              ? html`<p>These fields link to
            it, so they go too: ${inside.linkedFrom.map((f) => `“${f.label}” on ${many(f.type)}`).join(", ")}.</p>`
              : ""
          }
          ${inside.items ? html`<div class="field"><label for="sure">Type <strong>${plural(type)}</strong> to delete them</label><input id="sure" name="sure" required autocomplete="off" autocapitalize="none" spellcheck="false" /></div>` : ""}
          <div class="actions"><button class="danger">${inside.items ? `Delete ${countOf(inside.items, "item")} and remove` : "Remove"}</button></div>
            </form>
            </section>`
            : ""
        }`,
    });
  };
  const asked = (c: Context) => c.req.query("type") ?? "";
  app.get("/admin/types/change", (c) => change(c, asked(c)));

  app.post("/admin/types/rename", (c) => {
    const type = asked(c);
    const { name = "", several = "" } = formData(c);
    const sent = { one: String(name), many: String(several) };
    return orAgain(
      () => {
        const now = broker.kinds.rename(me(), type, sent.one, sent.many);
        return c.redirect(`/admin/types?${query({ renamed: now })}`, 303);
      },
      (problem) => change(c, type, problem, sent),
    );
  });

  app.post("/admin/types/call", (c) => {
    const type = asked(c);
    const { one, many, first } = formData(c);
    const sent = { one: String(one ?? ""), many: String(many ?? "") };
    return orAgain(
      () => {
        broker.kinds.call(me(), type, first ? null : sent);
        return c.redirect(`/admin/types?${query({ called: type })}`, 303);
      },
      (problem) => change(c, type, problem, sent),
    );
  });

  app.post("/admin/types/remove-type", (c) => {
    const type = asked(c);
    const { items } = broker.kinds.contents(me(), type);
    const sure = String(formData(c).sure ?? "")
      .trim()
      .toLowerCase();
    if (items && sure !== many(type))
      return change(c, type, {
        message: `Nothing was deleted. To be sure, type “${plural(type)}” first.`,
        fix: "It's at the bottom of this page. To keep what's in it, move everything to another type.",
      });
    return orAgain(
      () => {
        broker.kinds.remove(me(), type, { everything: items > 0 });
        const said = query({ gone: plural(type), items: String(items) });
        return c.redirect(`/admin/types?${said}`, 303);
      },
      (problem) => change(c, type, problem),
    );
  });

  const move = (
    c: Context,
    type: string,
    to: string,
    sent: Record<string, unknown> | null,
    problem?: Problem,
  ) => {
    if (!broker.moving.to(type).includes(to)) return c.notFound();
    const fields = broker.moving.fields(me(), type, to);
    const own = broker.kinds.find(me()).includes(type);
    const removed = broker.fields.find(me()).filter((f) => f.type === type && f.removed);
    return page(c, {
      title: `Move ${many(type)} to ${many(to)}`,
      back: [plural(type), `/admin/types/change?${query({ type })}`],
      status: problem ? 422 : 200,
      body: html`${wrong(problem)}<section class="card">
        <form method="post" action="/admin/types/move-items?${query({ type, to })}" data-busy="Moving…">${hidden(c)}
        ${
          fields.length
            ? html`<p>Choose where what's in each field goes.
          Fields with nothing in them aren't listed.</p>`
            : html`<p>No field has anything in it, so there's nothing to choose.</p>`
        }
        ${fields.map(({ name, label: called, items, fits, canAdd, suggested }, i) => {
          const start =
            suggested === undefined
              ? ""
              : typeof suggested === "string"
                ? `into:${suggested}`
                : "new";
          const chosen = sent ? String(sent[`to_${name}`] ?? "") : start;
          const option = (value: string, says: string) =>
            html`<option value="${value}" ${value === chosen ? "selected" : ""}>${says}</option>`;
          return html`<div class="field"><label for="field-${i}">${called}</label><select id="field-${i}" name="to_${name}" required aria-describedby="field-about-${i}">
            ${chosen ? "" : option("", "Choose")}
            ${fits.map((f) => option(`into:${f.name}`, f.label))}
            ${canAdd ? option("new", "A new field like it") : ""}
            ${option("none", "Leave it out, for good")}
          </select><small id="field-about-${i}" class="muted">In ${countOf(items, "item")}</small></div>`;
        })}
        ${
          removed.length
            ? html`<p>What's in fields you removed
          doesn't come along: ${removed.map((f) => `“${f.field.label}”`).join(", ")}. <a href="/admin/types">Bring them back</a> first if you need it.</p>`
            : ""
        }
        ${own ? html`<label class="check"><input type="checkbox" name="remove" value="1" ${!sent || sent.remove ? "checked" : ""} /> Remove ${many(type)} as a content type afterwards</label>` : ""}
        <p class="muted">${at(type) === at(to) ? "Pages keep their address." : html`Pages move to <code>${at(to)}</code>, and their old addresses redirect.`} Whoever works with ${many(to)} can work with these from then on, drafts too. The site is backed up first.</p>
        <div class="actions"><button class="primary">Move ${many(type)}</button><a class="button quiet" href="/admin/types">Cancel</a></div>
      </form></section>`,
    });
  };
  app.get("/admin/types/move-items", (c) => move(c, asked(c), c.req.query("to") ?? "", null));
  app.post("/admin/types/move-items", (c) => {
    const [type, to] = [asked(c), c.req.query("to") ?? ""];
    const body = formData(c);
    const places = Object.fromEntries(
      Object.entries(body).flatMap(([key, value]): [string, Place][] => {
        const place = String(value);
        if (!key.startsWith("to_") || !place) return [];
        const there =
          place === "new" ? { add: true as const } : place === "none" ? null : place.slice(5);
        return [[key.slice(3), there]];
      }),
    );
    return orAgain(
      () => {
        const { moved } = broker.moving.move(me(), type, to, places, {
          remove: body.remove === "1",
        });
        return c.redirect(`/admin/types?${query({ moved: String(moved), to })}`, 303);
      },
      (problem) => move(c, type, to, body, problem),
    );
  });

  return (c) => {
    const { renamed = "", called = "", gone = "", items = "", moved = "", to = "" } = c.req.query();
    const n = (text: string) => Number.parseInt(text, 10) || 0;
    const done = (title: string, body: Html) =>
      html`<section class="card theme-updated" role="status"><h2>${title}</h2><p>${body}</p></section>`;
    if (broker.types[renamed])
      return done(
        `They're called ${many(renamed)} now`,
        html`You find them under Content, as <a href="/admin/content/${renamed}">${plural(renamed)}</a>. Their pages are still at <code>${at(renamed)}</code>. If your theme has a layout for them, it goes by the name <code>${renamed}</code> now.`,
      );
    if (broker.types[called])
      return done(
        `They're called ${many(called)} now`,
        html`You find them under Content, as <a href="/admin/content/${called}">${plural(called)}</a>.`,
      );
    if (broker.types[to])
      return done(
        `${countOf(n(moved), "item")} moved to ${many(to)}`,
        html`You find them under <a href="/admin/content/${to}">${plural(to)}</a>, and their old addresses still work.
          Only those who work with ${many(to)} can edit them: <a href="/admin/roles/type/${to}">see who</a>.`,
      );
    if (gone)
      return done(
        `${gone.slice(0, 60)} is removed`,
        n(items)
          ? html`${countOf(n(items), "item")} went with it. The backup from just before is under <a href="/admin/backups">Backups</a>.`
          : html`Nothing was in it.`,
      );
    return "";
  };
}
