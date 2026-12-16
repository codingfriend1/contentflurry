import {
  ContentFlurryError,
  fieldLabel,
  isContentFlurryError,
  typeName as label,
  type OwnRule,
  type PublishRule,
  typeNames as plural,
  type RuleCondition,
  ruleFields,
  ruleOps,
  ruleSentence,
  rulesFor,
  ruleThan,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { singular } from "../html.ts";
import { countOf, readCondition } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

// What has to be right before something goes live. One card per kind of page, one box per rule.
const ruleWords: Partial<Record<PublishRule, readonly [title: string, hint: string]>> = {
  pictures: [
    "Every picture has a description",
    "For people who can't see it, and for search engines.",
  ],
  links: [
    "Links to your own site work",
    "Two new pages that link to each other can't both go first, so add one of those links later.",
  ],
  headings: [
    "Headings don't skip a level",
    "People who use screen readers find their way by them.",
  ],
  title: [
    "The title isn't too long",
    "Search engines show about 60 letters. A shorter title for search results is fine too.",
  ],
  summary: ["There's a summary", "Lists and search results show it."],
};

/** Addresses, and what's asked for before something goes live. */
export function ruleRoutes(app: Hono, admin: Admin): void {
  const { broker, me, page, hidden, fail, roleTypes, typeName, fieldName, conditionInput } = admin;

  // Where each kind of page lives. One box per kind, with a real address under it.
  const addressesPage = (c: Context, sent: Record<string, unknown> = {}, problem?: unknown) => {
    const moved = c.req.query("moved");
    const rows = broker.addresses(me()).map(({ type, prefix }) => {
      const value = typeof sent[type] === "string" ? String(sent[type]) : prefix;
      const example =
        broker.query(me(), type, { limit: 1 })[0]?.slug ??
        `my-${singular(type).replace(/ /g, "-")}`;
      return html`<div class="field">
        <label for="at-${type}">${plural(type)}</label>
        <input id="at-${type}" name="${type}" value="${value}" maxlength="60" autocapitalize="none" autocomplete="off" spellcheck="false" aria-describedby="now-${type}" />
        <small id="now-${type}" class="muted">Now: <code>/${prefix ? `${prefix}/` : ""}${example}</code></small>
      </div>`;
    });
    return page(
      c,
      "Addresses",
      html`<div class="page-head"><div><h1>Addresses</h1>
        <p class="lede">Choose the word that comes first in each kind of address. Pages are always at the top, like <code>/about</code>.</p></div></div>
        ${moved !== undefined ? html`<p class="notice" role="status">Saved. ${Number(moved) ? `${countOf(Number(moved), "page")} moved, and the old addresses redirect.` : ""}</p>` : ""}
        ${problem ? html`<section class="card error" role="alert">${isContentFlurryError(problem) ? html`<h2>${problem.message}</h2><p>${problem.fix}</p>` : "That didn't work. Try again."}</section>` : ""}
        <section class="card"><form method="post" action="/admin/addresses">
          ${hidden(c)}
          ${rows}
          <p class="muted">Leave one empty to put it at the top too. Everything moves as soon as you save, and old addresses redirect, so links and search results keep working.</p>
          <button class="primary">Save addresses</button>
        </form></section>`,
      problem ? 400 : 200,
    );
  };
  app.get("/admin/addresses", (c) => {
    try {
      return addressesPage(c);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/addresses", (c) => {
    const body = formData(c);
    const wanted = Object.fromEntries(
      broker
        .addresses(me())
        .flatMap(({ type }) =>
          typeof body[type] === "string" ? [[type, String(body[type])]] : [],
        ),
    );
    try {
      const { moved } = broker.setAddresses(me(), wanted);
      return c.redirect(`/admin/addresses?moved=${moved}`, 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code.startsWith("CF-RED"))
        return addressesPage(c, body, err);
      return fail(c, err);
    }
  });
  app.get("/admin/rules", (c) => {
    if (!broker.maySetPublishRules(me()))
      return fail(
        c,
        new ContentFlurryError("CF-AUTH007", {
          principal: me().name,
          action: "choose what has to be right before publishing",
          reason: "only people who manage the site can",
        }),
      );
    const on = broker.publishRules();
    const box = (type: string, rule: PublishRule, title: string, hint = "") =>
      html`<label class="check"><input type="checkbox" name="${type}" value="${rule}" ${on[type]?.includes(rule) ? "checked" : ""} /><span>${title}${hint ? html` <small class="muted">${hint}</small>` : ""}</span></label>`;
    const cards = Object.entries(broker.types).flatMap(([type, def]) => {
      const rules = rulesFor(def);
      if (!rules.length) return [];
      const fields = rules.filter((r) => r.startsWith("filled:"));
      return [
        html`<section class="card"><h2>${plural(type)}</h2>
          <input type="hidden" name="_types" value="${type}" />
          ${rules.filter((r) => !r.startsWith("filled:")).map((r) => box(type, r, ruleWords[r]?.[0] ?? r, ruleWords[r]?.[1]))}
          ${fields.length ? html`<fieldset><legend>Always filled in</legend>${fields.map((r) => box(type, r, fieldLabel(def, r.slice(7))))}</fieldset>` : ""}
        </section>`,
      ];
    });
    return page(
      c,
      "Before publishing",
      html`<div class="page-head"><div><h1>Before publishing</h1>
        <p class="lede">Choose what has to be right before something goes live. Until it is, nobody can publish it: not you, not Claude, and not on a schedule.</p></div></div>
        ${c.req.query("done") ? html`<p class="notice" role="status">Saved. These count from the next time something is published.</p>` : ""}
        ${ownRulesCard(c)}
        <h2>Ready-made</h2>
        <form method="post" action="/admin/rules">${hidden(c)}
          ${cards}
          <p class="muted">What's on your site now stays as it is. What you don't tick is still suggested while someone writes.</p>
          <button class="primary">Save rules</button>
        </form>`,
    );
  });
  // Rules put together by hand: "when this, that must be so".
  const ruleTypes = () =>
    roleTypes().filter(([t]) =>
      Object.values(broker.types[t]?.fields ?? {}).some((f) => ruleOps(f).length),
    );
  const sayOwnRule = (r: OwnRule): string => {
    const def = broker.types[r.type];
    if (!def)
      return `A rule about ${label(r.type).toLowerCase()}, which your site doesn't have any more.`;
    const said = ruleSentence(r, {
      types: broker.types,
      nameOf: (type, id) =>
        broker.types[type] ? broker.choices(me(), type, [id])[0]?.name : undefined,
    });
    return `${typeName(r.type)}: ${said.startsWith("When") ? `w${said.slice(1)}` : said}`;
  };
  const ownRulesCard = (c: Context) => {
    const all = broker.ownRules(me());
    const ideas = all.filter((r) => r.waiting);
    const rules = all.filter((r) => !r.waiting);
    const whose = (from: string) => (from === "agent" ? "Claude" : `The ${from} plugin`);
    const act = (
      r: { id: string },
      said: string,
      to: string,
      text: string,
      kind = "",
      confirm = "",
    ) =>
      html`<form method="post" action="/admin/rules/own/${encodeURIComponent(r.id)}/${to}" class="inline">${hidden(c)}<button class="small ${kind}" aria-label="${text}: ${said}" ${confirm ? html`data-confirm="${confirm}"` : ""}>${text}</button></form>`;
    return html`<section class="card"><h2>Your own rules</h2>
      <p class="muted">Such as “when a post is in Reviews, the cover must be filled in”.</p>
      ${
        ideas.length
          ? html`<h3 class="rule-ideas">Suggested</h3><ul class="checks own-rules">${ideas.map(
              (r) => {
                const said = sayOwnRule(r);
                const edit = `/admin/rules/own?id=${encodeURIComponent(r.id)}`;
                return html`<li><div class="grow"><strong>${said}</strong><span class="muted">${whose(r.from ?? "agent")} suggests this. It doesn't count yet.</span></div>
                <div class="actions">${r.broken ? html`<a class="button small primary" href="${edit}" aria-label="Fill in: ${said}">Fill in</a>` : html`${act(r, said, "on", "Turn on", "primary")}<a class="button small" href="${edit}" aria-label="Change: ${said}">Change</a>`}
                ${act(r, said, "off", "No thanks")}</div></li>`;
              },
            )}</ul>`
          : ""
      }
      ${
        rules.length
          ? html`<ul class="checks own-rules">${rules.map((r) => {
              const said = sayOwnRule(r);
              return html`<li><div class="grow"><strong>${said}</strong>
                ${r.broken ? html`<span class="warning">It doesn't count any more: ${r.broken}.</span>` : r.on ? "" : html`<span class="muted">Off</span>`}${r.from ? html`<span class="muted">${whose(r.from)} suggested it.</span>` : ""}</div>
                <div class="actions">${broker.types[r.type] ? html`<a class="button small" href="/admin/rules/own?id=${r.id}" aria-label="Change: ${said}">Change</a>` : ""}
                ${r.on ? act(r, said, "off", "Turn off") : r.broken ? "" : act(r, said, "on", "Turn on")}
                ${r.on ? "" : act(r, said, "deleted", "Delete", "danger", "Delete this rule?")}</div></li>`;
            })}</ul>`
          : ""
      }
      <form method="get" action="/admin/rules/own" class="filters"><label>Make a rule for
        <select name="type">${ruleTypes().map(([t, name]) => html`<option value="${t}" ${t === "post" ? "selected" : ""}>${name}</option>`)}</select></label>
        <button>Choose what it asks for</button></form>
    </section>`;
  };
  const ownRuleFrom = (body: ReturnType<typeof formData>): OwnRule => {
    const type = String(body.type ?? "");
    const fields = ruleFields(broker.types, type, broker.roleTypes());
    const read = (pre: string) => [
      ...fields.flatMap(({ path, field }) => readCondition(path, field, body, pre)),
      ...[body[`${pre}more`] ?? []].flat().map((w) => JSON.parse(String(w)) as RuleCondition),
    ];
    return { type, when: read("when_"), must: read("must_"), any: body.any === "1" };
  };
  const ownRulePage = (c: Context, rule: OwnRule, id = "", problem = "") => {
    const name = typeName(rule.type);
    const lower = name.toLowerCase();
    const def = broker.types[rule.type];
    const fields = ruleFields(broker.types, rule.type, broker.roleTypes());
    // "Author: Bio" is the bio of the post's author.
    const titleOf = (path: string, to?: string) => {
      const [via = "", name = ""] = path.split(".");
      return to
        ? `${fieldName(rule.type, via)}: ${fieldName(to, name)}`
        : fieldName(rule.type, path);
    };
    const part = (pre: "when_" | "must_", list: RuleCondition[], none: string) => {
      const first = new Map<string, RuleCondition>();
      const more = list.filter((w) => first.has(w.field) || !first.set(w.field, w));
      return html`${fields.map(({ path, field, to }) =>
        conditionInput(rule.type, path, field, first.get(path), {
          pre,
          none,
          ops: ruleOps(field),
          title: titleOf(path, to),
          than: def && !to ? ruleThan(def, path) : [],
        }),
      )}
        ${more.map((w) => html`<label class="inline"><input type="checkbox" name="${pre}more" value="${JSON.stringify(w)}" checked /> ${sayOwnRule({ type: rule.type, when: [], must: [w] })}</label>`)}`;
    };
    return page(
      c,
      `A rule for ${lower}`,
      html`<p class="crumb"><a href="/admin/rules">← Before publishing</a></p>
        <div class="page-head"><div><h1>A rule for ${lower}</h1>
          <p class="lede">Choose what has to be right, and when it counts.</p></div></div>
        ${problem ? html`<section class="card error" role="alert"><h2>This rule isn't saved yet</h2><p>${problem}</p></section>` : ""}
        <form method="post" action="/admin/rules/own" class="some-form with-preview" data-rule-form="/admin/rules/own/preview">
          ${hidden(c)}<input type="hidden" name="type" value="${rule.type}" />${id ? html`<input type="hidden" name="id" value="${id}" />` : ""}
          <div class="some-parts">
            <section class="card"><h2>What must be right</h2>
              <div class="conditions" data-conditions="Add something it must have ">${part("must_", rule.must, "Not asked for")}</div>
              <label class="check"><input type="checkbox" name="any" value="1" ${rule.any ? "checked" : ""} /> One of these is enough</label></section>
            <section class="card"><h2>When it counts</h2>
              <p class="muted">Leave this empty to ask it of all ${lower}. With more than one, all must be true.</p>
              <div class="conditions" data-conditions>${part("when_", rule.when, "Anything")}</div></section>
          </div>
          <aside class="card can-preview"><h2>In plain words</h2><div data-access-preview aria-live="polite"><p>${sayOwnRule(rule)}</p></div>
            <p class="muted">Nobody can publish past it, you included. You can turn it off at any time.</p></aside>
          <div class="actions"><button class="primary">Save and turn on</button><a class="button quiet" href="/admin/rules">Cancel</a></div>
        </form>`,
      problem ? 422 : 200,
    );
  };
  app.get("/admin/rules/own", (c) => {
    try {
      const id = c.req.query("id");
      const saved = broker.ownRules(me()).find((r) => r.id === id);
      const type = saved?.type ?? c.req.query("type") ?? "";
      if ((id && !saved) || !ruleTypes().some(([t]) => t === type)) return c.notFound();
      return ownRulePage(c, saved ?? { type, when: [], must: [] }, saved?.id);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules/own/preview", (c) => {
    try {
      broker.ownRules(me());
      const rule = ownRuleFrom(formData(c));
      return c.html(html`<div data-access-preview><p>${sayOwnRule(rule)}</p></div>`, 200, {
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules/own", (c) => {
    const body = formData(c);
    const id = typeof body.id === "string" ? body.id : undefined;
    try {
      const rule = ownRuleFrom(body);
      try {
        broker.saveOwnRule(me(), rule, id);
      } catch (err) {
        // Stay on the page, with everything as it was chosen.
        if (isContentFlurryError(err) && err.code === "CF-DOC013" && broker.types[rule.type])
          return ownRulePage(c, rule, id, `${err.message} ${err.fix}`);
        throw err;
      }
      return c.redirect("/admin/rules?done=1", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules/own/:id/:to{on|off|deleted}", (c) => {
    try {
      broker.setOwnRule(me(), c.req.param("id"), c.req.param("to") as "on" | "off" | "deleted");
      return c.redirect("/admin/rules?done=1", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules", (c) => {
    const body = formData(c);
    const list = (v: unknown) => [v ?? []].flat().map(String);
    try {
      broker.setPublishRules(
        me(),
        Object.fromEntries(list(body._types).map((type) => [type, list(body[type])])),
      );
      return c.redirect("/admin/rules?done=1", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
}
