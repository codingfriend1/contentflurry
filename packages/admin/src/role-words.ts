import {
  type AccessSummary,
  areas,
  type Condition,
  conditionOps,
  conditionsOf,
  contentVerbs,
  typeName as label,
  listed,
  typeNames as plural,
  type RuleCondition,
  type Sentence,
  type Verb,
  whereOf,
} from "@contentflurry/core";
import type { FieldDef, TypeDef } from "@contentflurry/schema";
import { html } from "hono/html";
import { localTime } from "./dates.ts";
import type { Html } from "./html.ts";
import type { formData } from "./session.ts";
import type { Areas, Frame, Session, SiteWords } from "./tools.ts";

/** What a role can open besides content, in words that follow "can". */
export const areaWords = [
  ["see images", "see images that aren't live"],
  ["write images", "add and edit images"],
  ["publish images", "let anyone open an image before a live page shows it"],
  ["delete images", "delete images"],
  ["manage comments", "look after comments"],
  ["manage members", "look after members of the public site"],
  ["manage redirects", "manage redirects"],
  ["manage themes", "choose and change the theme"],
  ["write html", "use raw HTML blocks"],
  ["suggest themes", "suggest design changes"],
  ["suggest plugins", "suggest plugins"],
  ["open admin", "open this admin already signed in, for Claude"],
] as const;
const isArea = (on: string) => Object.hasOwn(areas, on);

const opWords: Record<RuleCondition["op"], string> = {
  filled: "is filled in",
  contains: "contains",
  lacks: "doesn't contain",
  starts: "starts with",
  ends: "ends with",
  looks: "looks like",
  atLeast: "has at least",
  atMost: "has at most",
  shorter: "is shorter than",
  longer: "is longer than",
  is: "is",
  oneOf: "is one of",
  more: "is more than",
  from: "is at least",
  less: "is less than",
  upTo: "is at most",
  before: "is before",
  after: "is after",
  between: "is between",
  empty: "is empty",
};
const dayWords: Partial<typeof opWords> = { from: "is on or after", upTo: "is on or before" };
const opWord = (op: RuleCondition["op"], f: FieldDef | undefined) =>
  (f?.kind === "datetime" && dayWords[op]) || opWords[op];
export const andList = (words: string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
export const countOf = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const addressOf = (who: string) => `/admin/access?who=${encodeURIComponent(who)}`;

export function readCondition(
  name: string,
  f: FieldDef,
  body: ReturnType<typeof formData>,
  pre = "",
): RuleCondition[] {
  const op = String(body[`${pre}op_${name}`] ?? "");
  if (!op) return [];
  if (f.kind === "boolean") return [{ field: name, op: "is", value: op === "yes" }];
  if (op === "empty" || op === "filled") return [{ field: name, op }];
  const than = String(body[`${pre}than_${name}`] ?? "");
  if (than && ["is", "more", "less", "before", "after"].includes(op))
    return [{ field: name, op, than } as RuleCondition];
  if (op === "atLeast" || op === "atMost")
    return [{ field: name, op, value: Number(body[`${pre}n_${name}`] || Number.NaN) }];
  if (op === "shorter" || op === "longer")
    return [{ field: name, op, value: Number(body[`${pre}v_${name}`] || Number.NaN) }];
  const convert = (raw: unknown) => {
    const text = String(raw ?? "").trim();
    if (f.kind === "number") return text ? Number(text) : "";
    return f.kind === "datetime" && text ? `${text}:00.000Z` : text;
  };
  const raw = body[`${pre}v_${name}`];
  // The broker refuses a comparison or a value that doesn't fit, so nothing is dropped here.
  const value =
    op === "between"
      ? [convert(raw), convert(body[`${pre}to_${name}`])]
      : op === "oneOf"
        ? (Array.isArray(raw)
            ? raw
            : f.kind === "choice" || f.kind === "reference"
              ? [raw ?? ""]
              : String(raw ?? "").split(",")
          )
            .map((v) => String(v).trim())
            .filter(Boolean)
        : convert(raw);
  return [{ field: name, op, value } as Condition];
}

/** One line of a role as the form has it. The broker checks it. */
export function sentenceFrom(
  types: Readonly<Record<string, TypeDef>>,
  body: ReturnType<typeof formData>,
): Sentence {
  const on = listOf(body.on);
  const def = on.length === 1 ? types[on[0] ?? ""] : undefined;
  const where = whereOf(
    Object.entries(def?.fields ?? {}).flatMap(([n, f]) =>
      conditionOps[f.kind] ? (readCondition(n, f, body) as Condition[]) : [],
    ),
  );
  return {
    can: listOf(body.can) as Verb[],
    on,
    ...(body.whose ? { whose: String(body.whose) as "own" | "shared" } : {}),
    ...(Object.keys(where).length ? { where } : {}),
    ...(def && body.every === "some" ? { fields: listOf(body.field) } : {}),
  };
}
export const listOf = (v: unknown) => [v ?? []].flat().map(String);

/** Roles in plain words, and the controls that make a line of one. */
export function roleWords(admin: Session & Areas & Frame & SiteWords) {
  const { broker, me } = admin;

  const roleName = (r: string) => broker.roleLabel(r);
  /** The roles that can be given to a person, a group, Claude or a key: all but the fixed two. */
  const savedRoles = () => broker.roles(me()).filter((r) => !r.fixed);

  // Types a role can be given, in the order they appear in the admin; plugin data stays out.
  const roleTypes = () =>
    broker
      .roleTypes()
      .map((t) => [t, broker.types[t]] as const)
      .filter((e): e is readonly [string, NonNullable<(typeof e)[1]>] => Boolean(e[1]))
      .map(([t]) => [t, t === "navigation" ? "Menus" : plural(t)] as const);
  const fieldName = (type: string, name: string) =>
    broker.types[type]?.fields[name]?.label ?? label(name);
  const describeCondition = (type: string, w: Condition): string => {
    const field = broker.types[type]?.fields[w.field];
    const start = `${fieldName(type, w.field)} ${opWord(w.op, field)}`;
    if (!("value" in w)) return start;
    const values = (Array.isArray(w.value) ? w.value : [w.value]) as unknown[];
    const names =
      field?.kind === "reference"
        ? new Map(broker.choices(me(), field.to, values.map(String)).map((o) => [o.id, o.name]))
        : null;
    // A value still being chosen shows as a gap.
    if (!values.filter((v) => v !== "").length) return `${start} …`;
    const words = values.map((v) =>
      names
        ? (names.get(String(v)) ?? "something deleted")
        : typeof v === "boolean"
          ? v
            ? "yes"
            : "no"
          : field?.kind === "datetime"
            ? localTime(String(v))
            : field?.kind === "choice"
              ? (field.choices[String(v)] ?? String(v))
              : String(v),
    );
    return `${start} ${w.op === "between" ? words.join(" and ") : words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : words[0]}`;
  };
  /** One line of a role in words: "Write and publish posts and pages they made." */
  const describeSentence = (s: Sentence): string => {
    const can = new Set(listed(s.can));
    const kinds = listed(s.on).filter((on) => !isArea(on));
    const said: string[] = [];
    if (kinds.length) {
      // Doing something to an item includes seeing it, so only the most is said.
      const strong = contentVerbs.filter((v) => can.has(v) && v !== "read" && v !== "see");
      const verbs = strong.length
        ? strong
        : [can.has("see") ? ("see" as const) : ("read" as const)];
      const words = verbs.map((v) =>
        v === "see" ? "see drafts of" : v === "read" ? "read live" : v,
      );
      const whose = { own: " they made", shared: " they made or that are shared with them" };
      const type = kinds[0] ?? "";
      const when = conditionsOf(s.where, broker.types[type]).map((w) => describeCondition(type, w));
      said.push(
        `${andList(words)} ${andList(kinds.map((t) => typeName(t).toLowerCase()))}${s.whose ? whose[s.whose] : ""}${when.length ? `, only when ${andList(when)}` : ""}${s.fields ? `, only these fields: ${andList(s.fields.map((n) => fieldName(type, n)))}` : ""}`,
      );
    }
    for (const on of listed(s.on).filter(isArea))
      said.push(
        ...areaWords.flatMap(([key, words]) => {
          const [verb, area] = key.split(" ");
          // Seeing images is part of adding them.
          if (area !== on || !can.has(verb as Verb)) return [];
          return verb === "see" && can.size > 1 ? [] : [words];
        }),
      );
    const text = andList(said);
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  };
  const describeRole = (sentences: readonly Sentence[]) =>
    sentences.map(describeSentence).join(" ") || "Nothing yet.";
  const roleHelpOf = (r: { description: string; sentences: readonly Sentence[] }) =>
    r.description || describeRole(r.sentences);

  // Every line of every role someone has, each once, and which role it's from when there are several.
  const accessTable = (s: AccessSummary, who = "they"): Html => {
    if (s.everything)
      return html`<p class="can-all"><strong>Everything.</strong> All content, and also people, plugins, design, settings and backups.</p>`;
    if (!s.roles.length)
      return html`<p class="can-all"><strong>Nothing yet.</strong> ${who === "they" ? "They need" : "It needs"} a role first.</p>`;
    const lines = [...Map.groupBy(s.sentences, (x) => describeSentence(x.sentence))];
    return html`${
      lines.length
        ? html`<ul class="can-do">${lines.map(
            ([text, from]) =>
              html`<li>${text}${s.roles.length > 1 ? html` <span class="muted">${andList(from.map((x) => roleName(x.role)))}</span>` : ""}</li>`,
          )}</ul>`
        : html`<p class="can-all"><strong>Nothing yet.</strong> No line of ${who === "they" ? "their" : "its"} roles opens anything.</p>`
    }
      <p class="can-also">Everything else is closed.</p>`;
  };

  // The panel beside a form that says what the ticked roles add up to, before anything is saved.
  // The page script asks for it again at each change; without the script it shows what's saved now.
  const accessPreview = (
    title: string,
    choice: { roles: readonly string[]; groups?: readonly string[] },
  ) =>
    html`<aside class="card can-preview"><h2>${title}</h2><div data-access-preview aria-live="polite">${accessTable(broker.accessSummary(me(), choice))}</div></aside>`;

  // One field's condition. Choices that list several things cover "is" as well as "is one of".
  function conditionInput(
    type: string,
    name: string,
    f: FieldDef,
    now: RuleCondition | undefined,
    // Rules before publishing ask twice on one page, and can compare more.
    as: {
      pre?: string;
      ops?: readonly RuleCondition["op"][];
      none?: string;
      title?: string;
      than?: string[];
    } = {},
  ): Html {
    const { pre = "", none = "Anything", than = [] } = as;
    const other = now && "than" in now ? now.than : undefined;
    const pick = f.kind === "reference" || f.kind === "choice";
    const ops = (as.ops ?? conditionOps[f.kind] ?? []).filter((op) => !(pick && op === "is"));
    const counts = ops.includes("atLeast");
    const counted = now?.op === "atLeast" || now?.op === "atMost";
    const countOnly = f.kind === "media";
    const values = (now && "value" in now ? [now.value].flat() : []) as unknown[];
    const op = pick && now?.op === "is" ? "oneOf" : now?.op;
    const title = as.title ?? fieldName(type, name);
    const box = (n: string, v: unknown, text: string) =>
      f.kind === "datetime"
        ? html`<input type="datetime-local" name="${n}" value="${typeof v === "string" ? new Date(v).toISOString().slice(0, 16) : ""}" aria-label="${text}" />`
        : html`<input ${f.kind === "number" ? html`type="number" step="any"` : ""} name="${n}" value="${v === undefined ? "" : String(v)}" aria-label="${text}" />`;
    const options =
      f.kind === "choice"
        ? Object.entries(f.choices).map(([id, name]) => ({ id, name }))
        : f.kind === "reference"
          ? broker.choices(me(), f.to).sort((a, b) => a.name.localeCompare(b.name))
          : [];
    // A choice that's gone stays listed, so saving this page doesn't quietly drop it.
    const gone = values.filter((v) => pick && !counted && !options.some((o) => o.id === v));
    return html`<div class="condition"><span class="label">${title}</span>
      ${
        f.kind === "boolean"
          ? html`<select name="${pre}op_${name}" aria-label="${title}"><option value="">${none}</option><option value="yes" ${now && values[0] === true ? "selected" : ""}>is yes</option><option value="no" ${now && values[0] === false ? "selected" : ""}>is no</option></select>`
          : html`<select name="${pre}op_${name}" aria-label="${title}"><option value="">${none}</option>${ops.map((o) => html`<option value="${o}" ${o === op ? "selected" : ""}>${opWord(o, f)}</option>`)}</select>
            <span class="values">${counts ? html`<span class="count"><input type="number" min="1" step="1" name="${pre}n_${name}" value="${counted ? values[0] : ""}" aria-label="${title}: how many" /></span>` : ""}${
              countOnly
                ? ""
                : html`<span class="fixed">${
                    pick
                      ? html`<select name="${pre}v_${name}" data-picker multiple aria-label="${title}: choices">${options.map((o) => html`<option value="${o.id}" ${values.includes(o.id) ? "selected" : ""}>${o.name}</option>`)}${gone.map((v) => html`<option value="${String(v)}" selected>Something deleted</option>`)}</select>`
                      : html`${box(`${pre}v_${name}`, now?.op === "oneOf" ? values.join(", ") : values[0], `${title}: value`)}<span class="to"> and ${box(`${pre}to_${name}`, now?.op === "between" ? values[1] : undefined, `${title}: up to`)}</span>${ops.includes("oneOf") ? html`<small class="muted one-of">Separate them with commas</small>` : ""}`
                  }</span>`
            }${than.length ? html`<span class="than"><select name="${pre}than_${name}" aria-label="${title}: compared with"><option value="">this value</option>${than.map((n) => html`<option value="${n}" ${n === other ? "selected" : ""}>${fieldName(type, n)}</option>`)}</select></span>` : ""}${ops.includes("looks") ? html`<small class="muted pattern"># is a digit, @ a letter and * anything, like ABC-###</small>` : ""}</span>`
      }</div>`;
  }

  const typeName = (t: string) => roleTypes().find(([type]) => type === t)?.[1] ?? plural(t);

  return {
    typeName,
    roleName,
    roleHelpOf,
    savedRoles,
    accessTable,
    roleTypes,
    fieldName,
    conditionInput,
    describeRole,
    describeSentence,
    accessPreview,
  };
}
