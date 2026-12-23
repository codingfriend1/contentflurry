import {
  checksFor,
  isContentFlurryError,
  typeName as label,
  type Need,
  type ReadyCheck,
  type Rule,
  type RuleCondition,
  type RuleLevel,
  ruleFields,
  ruleLevels,
  ruleOps,
  ruleSentence,
  ruleThan,
  type SavedRule,
} from "@contentflurry/core";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";
import { type Html, typeWords } from "../../html.ts";
import { countOf, readCondition } from "../../role-words.ts";
import { formData } from "../../session.ts";

/** Why each ready-made check is worth asking for. */
const reasons: Record<ReadyCheck, string> = {
  pictures: "For people who can't see them, and for search engines.",
  links:
    "Two new pages that link to each other can't both go first, so add one of those links later.",
  headings: "People who use screen readers find their way by them.",
  title: "Search engines show about 60 letters. A shorter title for search results is fine too.",
  summary: "Lists and search results show it.",
};
const levelWords: Record<RuleLevel, string> = { off: "Off", warn: "Warn", stop: "Stop" };
const levelChoice = (name: string, now: RuleLevel, about: string) =>
  html`<select name="${name}" aria-label="${about}">${ruleLevels.map((l) => html`<option value="${l}" ${l === now ? "selected" : ""}>${levelWords[l]}</option>`)}</select>`;

/** Addresses, and what's asked for before something goes live. */
export const rulePages = new Hono<AdminEnv>();

// Where each kind of page lives. One box per kind, with a real address under it.
const addressesPage = async (
  c: Context<AdminEnv>,
  sent: Record<string, unknown> = {},
  problem?: unknown,
) => {
  const { broker, content, hidden, me, page } = c.var;
  const moved = c.req.query("moved");
  const rows: Html[] = [];
  for (const { type, prefix } of broker.addresses.find(me)) {
    const value = typeof sent[type] === "string" ? String(sent[type]) : prefix;
    const example =
      (await content.of(type).get({ query: {} }))?.slug ??
      `my-${typeWords(broker).singular(type).replace(/ /g, "-")}`;
    rows.push(html`<div class="field">
      <label for="at-${type}">${typeWords(broker).plural(type)}</label>
      <input id="at-${type}" name="${type}" value="${value}" maxlength="60" autocapitalize="none" autocomplete="off" spellcheck="false" aria-describedby="now-${type}" />
      <small id="now-${type}" class="muted">Now: <code>/${prefix ? `${prefix}/` : ""}${example}</code></small>
    </div>`);
  }
  return page(c, {
    title: "Addresses",
    lede: html`Choose the word that comes first in each kind of address. Pages are always at the top, like <code>/about</code>.`,
    status: problem ? 400 : 200,
    body: html`${moved !== undefined ? html`<p class="notice" role="status">Saved. ${Number(moved) ? `${countOf(Number(moved), "page")} moved, and the old addresses redirect.` : ""}</p>` : ""}
      ${
        problem
          ? html`<section class="card error" role="alert">${
              isContentFlurryError(problem)
                ? html`<h2>${problem.message}</h2>
        <p>${problem.fix}</p>`
                : "That didn't work. Try again."
            }</section>`
          : ""
      }
      <section class="card"><form method="post" action="/admin/addresses">
        ${hidden(c)}
        ${rows}
        <p class="muted">Leave one empty to put it at the top too.
          Everything moves as soon as you save, and old addresses redirect, so links and search results keep working.</p>
        <button class="primary">Save addresses</button>
      </form></section>`,
  });
};
rulePages.get("/addresses", (c) => {
  return addressesPage(c);
});
rulePages.post("/addresses", (c) => {
  const { broker, me, fail } = c.var;
  const body = formData(c);
  const wanted = Object.fromEntries(
    broker.addresses
      .find(me)
      .flatMap(({ type }) => (typeof body[type] === "string" ? [[type, String(body[type])]] : [])),
  );
  try {
    const { moved } = broker.addresses.update(me, wanted);
    return c.redirect(`/admin/addresses?moved=${moved}`, 303);
  } catch (err) {
    if (isContentFlurryError(err, "CF-RED")) return addressesPage(c, body, err);
    return fail(c, err);
  }
});
const ruleTypes = (c: Context<AdminEnv>) => {
  const { broker, roleTypes } = c.var;
  return roleTypes().filter(([t]) =>
    Object.values(broker.types[t]?.fields ?? {}).some((f) => ruleOps(f).length),
  );
};
const sayRule = (c: Context<AdminEnv>, r: Rule): string => {
  const { broker, me } = c.var;
  if (!broker.types[r.type])
    return `A rule about ${label(r.type).toLowerCase()}, which your site doesn't have any more.`;
  return ruleSentence(r, {
    types: broker.types,
    nameOf: (type, id) =>
      broker.types[type] ? broker.choices(me, type, [id])[0]?.name : undefined,
  });
};
const whose = (from: string) => (from === "agent" ? "Claude" : `The ${from} plugin`);
const editAddress = (r: SavedRule) => `/admin/rules/one?id=${encodeURIComponent(r.id)}`;

const ideasCard = (c: Context<AdminEnv>, ideas: SavedRule[]) => {
  const { hidden, typeName } = c.var;
  return html`<section class="card"><h2>Suggested</h2><ul class="checks own-rules">${ideas.map(
    (r) => {
      const said = `${typeName(r.type)}: ${sayRule(c, r)}`;
      const decide = (level: RuleLevel, text: string, kind = "") =>
        html`<form method="post" action="/admin/rules" class="inline">${hidden(c)}<button class="small ${kind}" name="${r.id}" value="${level}" aria-label="${text}: ${said}">${text}</button></form>`;
      const change = (text: string, kind = "") =>
        html`<a class="button small ${kind}" href="${editAddress(r)}" aria-label="${text}: ${said}">${text}</a>`;
      return html`<li>
      <div class="grow"><strong>${said}</strong><span class="muted">${whose(r.from ?? "agent")} suggests this. It doesn't count yet.</span></div>
      <div class="actions">${r.broken ? change("Fill in", "primary") : html`${decide("stop", "Turn on", "primary")}${change("Change")}`}${decide("off", "No thanks")}</div>
        </li>`;
    },
  )}</ul></section>`;
};

const ruleLine = (c: Context<AdminEnv>, r: SavedRule) => {
  const said = sayRule(c, r);
  const [need] = r.must;
  const about = r.ready && need && "check" in need ? reasons[need.check] : "";
  return html`<li><div class="grow"><strong>${said}</strong>
    ${about ? html`<span class="muted">${about}</span>` : ""}${r.broken ? html`<span class="warning">It doesn't count: ${r.broken}.</span>` : ""}${r.from ? html`<span class="muted">${whose(r.from)} suggested it.</span>` : ""}</div>
    <div class="actions">${r.ready ? "" : html`<a class="button small" href="${editAddress(r)}" aria-label="Change: ${said}">Change</a>`}
      ${r.broken || r.level === "waiting" ? "" : levelChoice(r.id, r.level, said)}</div></li>`;
};

rulePages.get("/rules", (c) => {
  const { broker, me, page, hidden, typeName } = c.var;
  const all = broker.rules.find(me);
  const ideas = all.filter((r) => r.level === "waiting");
  const rules = all.filter((r) => r.level !== "waiting");
  // Kinds that are gone are listed too, so a rule about one can still be deleted.
  const types = [...new Set([...ruleTypes(c).map(([t]) => t), ...rules.map((r) => r.type)])];
  const add = (t: string) => `/admin/rules/one?type=${encodeURIComponent(t)}`;
  const cards = types.map((t) => ({ t, rules: rules.filter((r) => r.type === t) }));
  const bare = cards.filter((k) => !k.rules.length);
  return page(c, {
    title: "Before publishing",
    lede: "Choose what has to be right before something goes live.",
    body: html`${c.req.query("done") ? html`<p class="notice" role="status">Saved. This counts from the next time something is published.</p>` : ""}
      <p><strong>Warn</strong> says so first, and whoever publishes can go on. <strong>Stop</strong> means nobody can publish until it's right:
        not you, not Claude, and not on a schedule.</p>
      ${ideas.length ? ideasCard(c, ideas) : ""}
      <form method="post" action="/admin/rules">${hidden(c)}
        ${cards
          .filter((k) => k.rules.length)
          .map(
            (k) => html`<section class="card"><div class="card-head"><h2>${typeName(k.t)}</h2>
              ${broker.types[k.t] ? html`<a class="button small" href="${add(k.t)}" aria-label="Make a rule for ${typeName(k.t).toLowerCase()}">Make a rule</a>` : ""}</div>
              <ul class="checks own-rules">${k.rules.map((r) => ruleLine(c, r))}</ul></section>`,
          )}
        <p class="muted">What's on your site now stays as it is. What's off is still suggested while someone writes.</p>
        <div class="actions"><button class="primary">Save rules</button></div>
      </form>
      ${bare.length ? html`<p class="muted">You can also make a rule for ${bare.map((k, i) => html`${i ? ", " : ""}<a href="${add(k.t)}">${typeName(k.t).toLowerCase()}</a>`)}.</p>` : ""}`,
  });
});
const ruleFrom = (c: Context<AdminEnv>, body: ReturnType<typeof formData>): Rule => {
  const { broker } = c.var;
  const type = String(body.type ?? "");
  const fields = ruleFields(broker.types, type, broker.roles.types());
  const read = (pre: string) => [
    ...fields.flatMap(({ path, field }) => readCondition(path, field, body, pre)),
    ...[body[`${pre}more`] ?? []].flat().map((w) => JSON.parse(String(w)) as RuleCondition),
  ];
  const checks = [body.check ?? []].flat().map((check) => ({ check }) as Need);
  const must = [...checks, ...read("must_")];
  return { type, when: read("when_"), must, any: body.any === "1" };
};
const rulePage = (c: Context<AdminEnv>, rule: Rule, level: RuleLevel, id = "", problem = "") => {
  const { broker, page, button, hidden, typeName, fieldName, conditionInput } = c.var;
  const name = typeName(rule.type);
  const lower = name.toLowerCase();
  const def = broker.types[rule.type];
  const fields = ruleFields(broker.types, rule.type, broker.roles.types());
  const needed = rule.must.flatMap((n) => ("check" in n ? [n.check] : []));
  const compared = rule.must.flatMap((n) => ("check" in n ? [] : [n]));
  // "Parent: Excerpt" is the excerpt of the page's parent.
  const titleOf = (path: string, to?: string) => {
    const [via = "", name = ""] = path.split(".");
    return to ? `${fieldName(rule.type, via)}: ${fieldName(to, name)}` : fieldName(rule.type, path);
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
      ${more.map((w) => html`<label class="inline"><input type="checkbox" name="${pre}more" value="${JSON.stringify(w)}" checked /> ${sayRule(c, { type: rule.type, when: [], must: [w] })}</label>`)}`;
  };
  return page(c, {
    title: `A rule for ${lower}`,
    back: ["Before publishing", "/admin/rules"],
    lede: "Choose what has to be right, and when it counts.",
    status: problem ? 422 : 200,
    body: html`${problem ? html`<section class="card error" role="alert"><h2>This rule isn't saved yet</h2><p>${problem}</p></section>` : ""}
      <form method="post" action="/admin/rules/one" class="some-form with-preview" data-rule-form="/admin/rules/one/preview">
        ${hidden(c)}<input type="hidden" name="type" value="${rule.type}" />${id ? html`<input type="hidden" name="id" value="${id}" />` : ""}
        <div class="some-parts">
          <section class="card"><h2>What must be right</h2>
            ${def ? checksFor(def).map((k) => html`<label class="check"><input type="checkbox" name="check" value="${k}" ${needed.includes(k) ? "checked" : ""} /> ${ruleSentence({ type: rule.type, when: [], must: [{ check: k }] }, { types: broker.types, nameOf: () => undefined }).replace(/\.$/, "")}</label>`) : ""}
            <div class="conditions" data-conditions="Add something it must have ">${part("must_", compared, "Not asked for")}</div>
            <label class="check"><input type="checkbox" name="any" value="1" ${rule.any ? "checked" : ""} /> One of these is enough</label></section>
          <section class="card"><h2>When it counts</h2>
            <p class="muted">Leave this empty to ask it of all ${lower}. With more than one, all must be true.</p>
            <div class="conditions" data-conditions>${part("when_", rule.when, "Anything")}</div></section>
        </div>
        <aside class="card can-preview"><h2>In plain words</h2><div data-access-preview aria-live="polite"><p>${sayRule(c, rule)}</p></div>
          <label class="field">If it isn't right ${levelChoice("level", level, "If it isn't right")}</label>
          <p class="muted">Stop means nobody can publish past it, you included. You can change this at any time.</p></aside>
        <div class="actions"><button class="primary">Save rule</button><a class="button quiet" href="/admin/rules">Cancel</a></div>
      </form>
      ${
        id && !id.startsWith("plugin:")
          ? html`<section class="card">
        <h2>Delete this rule</h2>
        <p class="muted">What's on your site stays as it is.</p>${button(c, `/admin/rules/remove?id=${encodeURIComponent(id)}`, "Delete rule", "danger", "Delete this rule?")}</section>`
          : ""
      }`,
  });
};
rulePages.get("/rules/one", (c) => {
  const { broker, me } = c.var;
  const id = c.req.query("id");
  const saved = broker.rules.find(me).find((r) => r.id === id && !r.ready);
  if (id && !saved) return c.notFound();
  const type = saved?.type ?? c.req.query("type") ?? "";
  // One about something that's gone can't be changed, but it can be deleted.
  if (!saved && !ruleTypes(c).some(([t]) => t === type)) return c.notFound();
  const level = !saved || saved.level === "waiting" ? "stop" : saved.level;
  return rulePage(c, saved ?? { type, when: [], must: [] }, level, saved?.id);
});
rulePages.post("/rules/one/preview", (c) => {
  const { broker, me } = c.var;
  broker.rules.find(me);
  const rule = ruleFrom(c, formData(c));
  return c.html(html`<div data-access-preview><p>${sayRule(c, rule)}</p></div>`, 200, {
    "Cache-Control": "no-store",
  });
});
const levelFrom = (value: unknown) => ruleLevels.find((l) => l === value);
rulePages.post("/rules/one", (c) => {
  const { broker, me } = c.var;
  const body = formData(c);
  const id = typeof body.id === "string" ? body.id : undefined;
  const rule = ruleFrom(c, body);
  const level = levelFrom(body.level) ?? "stop";
  try {
    broker.rules.save(me, rule, level, id);
  } catch (err) {
    // Stay on the page, with everything as it was chosen.
    if (isContentFlurryError(err, "CF-DOC013") && broker.types[rule.type])
      return rulePage(c, rule, level, id, `${err.message} ${err.fix}`);
    throw err;
  }
  return c.redirect("/admin/rules?done=1", 303);
});
rulePages.post("/rules/remove", (c) => {
  const { broker, me } = c.var;
  broker.rules.remove(me, c.req.query("id") ?? "");
  return c.redirect("/admin/rules?done=1", 303);
});
rulePages.post("/rules", (c) => {
  const { broker, me } = c.var;
  const levels = Object.entries(formData(c)).flatMap(([id, value]) => {
    const level = levelFrom(value);
    return level ? [[id, level] as const] : [];
  });
  broker.rules.set(me, Object.fromEntries(levels));
  return c.redirect("/admin/rules?done=1", 303);
});
