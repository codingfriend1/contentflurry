import {
  type AbilityPermission,
  type Cap,
  ContentFlurryError,
  days,
  isData,
  type Limits,
  type SiteAbility,
  siteAbilities,
} from "@contentflurry/core";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "../../env.ts";
import { listOf } from "../../role-words.ts";
import { formData } from "../../session.ts";
import { markOf, pageOf, savedRole } from "./roles.ts";

/** At /admin/roles/abilities: what a role can do that isn't data, with its limits (D-254). */
export const abilityPages = new Hono<AdminEnv>();

const open = Object.entries(siteAbilities as Readonly<Record<string, SiteAbility>>).filter(
  ([, def]) => !def.reserved,
);
const defOf = (name: string): SiteAbility | undefined => open.find(([n]) => n === name)?.[1];

/** The role and the permission a page was opened on, as it still is. */
function found(c: Context<AdminEnv>, body: Record<string, unknown>) {
  const role = savedRole(c, String(body.role ?? ""));
  if (body.n === undefined || body.n === "") return { role, index: -1, now: undefined };
  const index = Number(body.n);
  const now = role.permissions[index];
  if (!now || isData(now) || markOf(now) !== body.was)
    throw new ContentFlurryError("CF-AUTH004", {
      name: role.name,
      reason: "it was changed on another page; go back to the role and try again",
    });
  return { role, index, now };
}

const per = [
  ["hour", "an hour"],
  ["day", "a day"],
  ["month", "a month"],
] as const;
const toldWords = [
  ["owner", "The owner"],
  ["subject", "The person it's about"],
  ["managers", "The managers"],
] as const;

abilityPages.get("/", (c) => {
  const { hidden, page } = c.var;
  const { role, now } = found(c, c.req.query());
  const name = now?.abilities[0] ?? c.req.query("ability") ?? open[0]?.[0] ?? "";
  const def = defOf(name);
  if (!def) return c.notFound();
  const limits: Limits = now?.limits ?? {};
  const takes = (kind: string) => (def.takes as readonly string[]).includes(kind);
  const cap = Array.isArray(limits.most) ? (limits.most[0] as Cap | undefined) : undefined;
  const names = (list: Readonly<Record<string, string>> | undefined, key: "for" | "carries") => {
    const chosen = limits[key];
    return html`<fieldset class="checks plain"><legend>${key === "for" ? "What it's for" : "What it may carry"}</legend>
      <label class="check"><input type="checkbox" name="${key}" value="any" ${!chosen || chosen === "any" ? "checked" : ""} /> Anything</label>
      ${Object.entries(list ?? {}).map(([n, words]) => html`<label class="check"><input type="checkbox" name="${key}" value="${n}" ${Array.isArray(chosen) && chosen.includes(n) ? "checked" : ""} /> ${words}</label>`)}
    </fieldset>`;
  };
  const when = limits.when && limits.when !== "any" ? limits.when : undefined;
  return page(c, {
    title: now ? "Change what it can do" : "Add something it can do",
    back: [role.name, pageOf(role.id)],
    body: html`<form method="post" action="/admin/roles/abilities" class="card role-form">
      ${hidden(c)}
      <input type="hidden" name="role" value="${role.id}" />
      ${now ? html`<input type="hidden" name="n" value="${c.req.query("n")}" /><input type="hidden" name="was" value="${markOf(now)}" />` : ""}
      <label class="field">It can
        <select name="ability" ${now ? "disabled" : ""}>${open.map(([n, d]) => html`<option value="${n}" ${n === name ? "selected" : ""}>${d.says}</option>`)}</select>
      </label>
      ${now ? html`<input type="hidden" name="ability" value="${name}" />` : ""}
      ${takes("for") ? names(def.purposes, "for") : ""}
      ${takes("carries") ? names(def.data, "carries") : ""}
      ${
        takes("most")
          ? html`<fieldset class="checks plain"><legend>How often</legend>
            <label class="check"><input type="radio" name="most" value="any" ${cap ? "" : "checked"} /> As often as they like</label>
            <label class="check"><input type="radio" name="most" value="cap" ${cap ? "checked" : ""} /> At most
              <input type="number" name="count" min="1" step="1" value="${cap?.count ?? 1}" aria-label="How many" class="short" />
              <select name="per" aria-label="In how long">${per.map(([v, w]) => html`<option value="${v}" ${cap?.per === v ? "selected" : ""}>${w}</option>`)}</select>
              <select name="each" aria-label="Counted for">
                <option value="person" ${cap?.each !== "app" ? "selected" : ""}>for each person</option>
                <option value="app" ${cap?.each === "app" ? "selected" : ""}>for everyone together</option>
              </select></label>
          </fieldset>`
          : ""
      }
      ${
        takes("when")
          ? html`<fieldset class="checks plain"><legend>When</legend>
            ${days.map((d) => html`<label class="inline"><input type="checkbox" name="days" value="${d}" ${!when?.days || when.days.includes(d) ? "checked" : ""} /> ${d}</label>`)}
            <p><label class="inline">From <input type="time" name="start" value="${when?.hours?.[0] ?? ""}" /></label>
            <label class="inline">to <input type="time" name="end" value="${when?.hours?.[1] ?? ""}" /></label></p>
            <p class="muted">In the site's time zone. Leave the times empty for all day.</p>
          </fieldset>`
          : ""
      }
      ${
        takes("confirm")
          ? html`<fieldset class="checks plain"><legend>Before it happens</legend>
            <label class="check"><input type="radio" name="confirm" value="none" ${limits.confirm !== "passkey" ? "checked" : ""} /> Nothing more</label>
            <label class="check"><input type="radio" name="confirm" value="passkey" ${limits.confirm === "passkey" ? "checked" : ""} /> They confirm it's them with a passkey</label>
          </fieldset>`
          : ""
      }
      ${
        takes("tell")
          ? html`<fieldset class="checks plain"><legend>Who is told</legend>
            ${toldWords.map(([v, w]) => html`<label class="check"><input type="checkbox" name="tell" value="${v}" ${limits.tell?.includes(v) ? "checked" : ""} /> ${w}</label>`)}
          </fieldset>`
          : ""
      }
      <div class="actions"><button class="primary">${now ? "Save changes" : "Add"}</button><a class="button quiet" href="${pageOf(role.id)}">Cancel</a></div>
    </form>`,
  });
});

/** The limits the form sent, for the limits this ability takes. The broker checks the rest. */
function limitsOf(def: SiteAbility, body: Record<string, unknown>, kept: Limits): Limits {
  const takes = (kind: string) => (def.takes as readonly string[]).includes(kind);
  const named = (key: "for" | "carries") => {
    const list = listOf(body[key]);
    return list.includes("any") || !list.length ? ("any" as const) : list;
  };
  const start = String(body.start ?? "");
  const end = String(body.end ?? "");
  const chosenDays = listOf(body.days) as (typeof days)[number][];
  const when =
    chosenDays.length === days.length && !start && !end
      ? ("any" as const)
      : {
          ...(chosenDays.length < days.length ? { days: chosenDays } : {}),
          ...(start || end ? { hours: [start, end] as const } : {}),
        };
  return {
    ...(takes("to") ? { to: kept.to ?? "any" } : {}),
    ...(takes("for") ? { for: named("for") } : {}),
    ...(takes("carries") ? { carries: named("carries") } : {}),
    ...(takes("most")
      ? {
          most:
            body.most === "cap"
              ? [
                  {
                    count: Number(body.count),
                    per: String(body.per),
                    each: String(body.each),
                  } as Cap,
                ]
              : ("any" as const),
        }
      : {}),
    ...(takes("when") ? { when } : {}),
    // The form doesn't show conditions on a record yet, so a role keeps the ones it has.
    ...(takes("if") ? { if: kept.if ?? true } : {}),
    ...(takes("confirm") ? { confirm: body.confirm === "passkey" ? "passkey" : "none" } : {}),
    ...(takes("tell") ? { tell: listOf(body.tell) as Limits["tell"] } : {}),
  } as Limits;
}

abilityPages.post("/", (c) => {
  const { broker, me } = c.var;
  const body = formData(c);
  const { role, index, now } = found(c, body);
  const name = String(body.ability ?? "");
  const def = defOf(name);
  if (!def) return c.notFound();
  const next: AbilityPermission = {
    can: ["do"],
    abilities: [name],
    limits: limitsOf(def, body, now?.limits ?? {}),
  };
  const permissions =
    index < 0
      ? [...role.permissions, next]
      : role.permissions.map((p, i) => (i === index ? next : p));
  broker.roles.update(me, role.id, { permissions });
  return c.redirect(`${pageOf(role.id)}&done=updated`);
});

abilityPages.post("/remove", (c) => {
  const { broker, me } = c.var;
  const { role, index } = found(c, c.req.query());
  broker.roles.update(me, role.id, {
    permissions: role.permissions.filter((_, i) => i !== index),
  });
  return c.redirect(`${pageOf(role.id)}&done=updated`);
});
