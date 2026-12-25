import {
  type AbilityPermission,
  type AccessSummary,
  type Permission as AnyPermission,
  all,
  areas,
  type Can,
  type Condition,
  capWords,
  conditionOps,
  conditionsOf,
  ifOf,
  isData,
  typeName as label,
  linkOf,
  type DataPermission as Permission,
  published,
  type RuleCondition,
  siteAbilities,
  type Whose,
  within,
} from "@contentflurry/core";
import { type ContentType, type FieldDef, linksTo } from "@contentflurry/schema";
import { html } from "hono/html";
import { localTime } from "./dates.ts";
import type { Html } from "./html.ts";
import { typeWords } from "./html.ts";
import type { formData } from "./session.ts";
import type { Areas, Frame, Session, SiteWords } from "./tools.ts";

const whole = { fields: [all], whose: "any", if: true } as const;
const going = { fields: [published], whose: "any", if: true } as const;
/** What a role can open besides content, in words that follow "can". Each is one permission. */
export const areaBoxes: readonly (readonly [id: string, words: string, Permission])[] = [
  ["see-images", "see images that aren't live", { can: ["see"], tables: ["images"], ...whole }],
  [
    "write-images",
    "add and edit images",
    { can: ["see", "create", "write"], tables: ["images"], ...whole },
  ],
  [
    "publish-images",
    "let anyone open an image before a live page shows it",
    { can: ["write"], tables: ["images"], ...going },
  ],
  [
    "delete-own-images",
    "delete images they added",
    { can: ["delete"], tables: ["images"], whose: "own", if: true },
  ],
  [
    "delete-images",
    "delete any image",
    { can: ["delete"], tables: ["images"], whose: "any", if: true },
  ],
  ["comments", "look after comments", { can: ["write"], tables: ["comments"], ...whole }],
  [
    "members",
    "look after members of the public site",
    { can: ["see", "create", "write", "delete"], tables: ["members"], ...whole },
  ],
  [
    "groups",
    "make and change groups of members",
    { can: ["see", "create", "write", "delete"], tables: ["groups"], ...whole },
  ],
  [
    "redirects",
    "see and add redirects",
    { can: ["see", "create"], tables: ["redirects"], ...whole },
  ],
  [
    "themes",
    "choose and change the theme",
    { can: ["see", "create", "write", "delete"], tables: ["themes"], ...going },
  ],
  [
    "suggest-themes",
    "suggest design changes",
    { can: ["see", "create"], tables: ["themes"], ...whole },
  ],
  [
    "plugin-pages",
    "open plugins' own pages, except charts of readers",
    { can: ["see"], tables: ["plugins"], ...whole },
  ],
  ["suggest-plugins", "suggest plugins", { can: ["see", "create"], tables: ["plugins"], ...whole }],
];
/** The boxes that one permission, or all of a role, ticks. */
export const boxesIn = (permissions: readonly AnyPermission[]) =>
  areaBoxes.filter(([, , box]) => permissions.some((p) => isData(p) && within(box, p)));
const isArea = (table: string) => Object.hasOwn(areas, table);

const told = { owner: "the owner", subject: "the person it's about", managers: "the managers" };
/** A permission for abilities in words: "Back up the site, at most 1 a day for each person." */
function abilityWords(p: AbilityPermission): string {
  const defs = p.abilities.map((name) =>
    Object.hasOwn(siteAbilities, name)
      ? siteAbilities[name as keyof typeof siteAbilities]
      : undefined,
  );
  const said = andList(defs.map((def, i) => def?.says ?? p.abilities[i] ?? ""));
  const { to, most, when, confirm, tell } = p.limits;
  const named = (list: "any" | readonly string[] | undefined, words: string) =>
    list && list !== "any" ? `, only ${words} ${andList([...list])}` : "";
  const parts = [
    to === "self"
      ? ", only to themselves"
      : to && to !== "any"
        ? `, only to ${andList([...("audience" in to ? to.audience : "record" in to ? to.record : to.addresses)])}`
        : "",
    named(p.limits.for, "for"),
    named(p.limits.carries, "carrying"),
    most && most !== "any" ? `, at most ${andList(most.map(capWords))}` : "",
    when && when !== "any"
      ? `, only ${andList([
          ...(when.days ? [`on ${andList([...when.days])}`] : []),
          ...(when.hours ? [`from ${when.hours[0]} to ${when.hours[1]}`] : []),
          ...(when.from ? [`from ${when.from}`] : []),
          ...(when.until ? [`until ${when.until}`] : []),
        ])}`
      : "",
    p.limits.if && p.limits.if !== true ? ", only when its record fits the role's conditions" : "",
    confirm === "passkey"
      ? ", once they've confirmed it's them with a passkey"
      : typeof confirm === "object"
        ? `, once someone else who may do it says yes${confirm.above ? ` above ${confirm.above.amount} ${confirm.above.currency}` : ""}`
        : "",
  ];
  const text = `${said}${parts.join("")}.${tell?.length ? ` It tells ${andList(tell.map((t) => told[t]))}.` : ""}`;
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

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
const orList = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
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

/** One permission as the form has it. The broker checks it. */
export function permissionFrom(
  types: Readonly<Record<string, ContentType>>,
  teams: readonly { kind: string }[],
  body: ReturnType<typeof formData>,
): Permission {
  const tables = listOf(body.table);
  const def = tables.length === 1 ? types[tables[0] ?? ""] : undefined;
  const conditions = Object.entries(def?.fields ?? {}).flatMap(([n, f]) =>
    conditionOps[f.kind] ? (readCondition(n, f, body) as Condition[]) : [],
  );
  if (body.live) conditions.push({ field: published, op: "is", value: body.live === "yes" });
  const can = listOf(body.can) as Can[];
  const writes = can.includes("write");
  const fields = [
    ...(body.every === "some" ? (def ? listOf(body.field) : []) : [all]),
    ...(writes && body.published ? [published] : []),
  ];
  const named = [...new Set(teams.map((g) => g.kind))].flatMap((kind) => {
    const names = listOf(body[`in_${kind}`]).filter(Boolean);
    return names.length ? [[kind, names.length > 1 ? { $in: names } : (names[0] ?? "")]] : [];
  });
  const whose = body.whose === "teams" ? Object.fromEntries(named) : String(body.whose ?? "");
  return {
    can,
    tables,
    ...(writes || can.includes("see") ? { fields } : {}),
    whose: whose as Whose,
    if: ifOf(conditions),
  } as Permission;
}
export const listOf = (v: unknown) => [v ?? []].flat().map(String);

/** Whose records, in words that follow them: "posts they made". */
function whoseWords(whose: Whose): string {
  if (whose === "own") return " they made";
  if (whose === "shared") return " they made or that are shared with them";
  if (typeof whose === "string") return "";
  const teams = Object.values(whose).map((names) =>
    orList(typeof names === "string" ? [names] : names.$in),
  );
  return teams.length ? ` made by someone in ${andList(teams)}` : " made by someone in …";
}

/** Roles in plain words, and the controls that make a line of one. */
export function roleWords(admin: Session & Areas & Frame & SiteWords) {
  const { broker, me } = admin;
  const { plural } = typeWords(broker);

  const roleName = (r: string) => broker.roles.label(r);
  /** The roles that can be given to a person, a team, Claude or a key: all but the fixed two. */
  const savedRoles = () => broker.roles.find(me()).filter((r) => !r.fixed);

  // Types a role can be given, in the order they appear in the admin; plugin data stays out.
  const roleTypes = () =>
    broker.roles
      .types()
      .map((t) => [t, broker.types[t]] as const)
      .filter((e): e is readonly [string, NonNullable<(typeof e)[1]>] => Boolean(e[1]))
      .map(([t]) => [t, plural(t)] as const);
  // What the site keeps about people, read like a type's fields. No type can have a space in its name.
  const people = "people fields";
  const defOf = (type: string) =>
    type === people ? { fields: broker.peopleFields } : broker.types[type];
  const fieldName = (type: string, name: string) => defOf(type)?.fields[name]?.label ?? label(name);
  const describeCondition = (type: string, w: Condition): string => {
    if (w.field === published && "value" in w) return w.value ? "it's live" : "it isn't live";
    // `book.open`: a field of what it links to, such as “its book's Open is yes”.
    const [via, inner] = linkOf(w.field) ?? [];
    const to = via ? broker.types[type]?.fields[via] : undefined;
    if (via && inner && to?.kind === "reference")
      return `its ${fieldName(type, via).toLowerCase()}'s ${describeCondition(linksTo(to)[0] ?? "", { ...w, field: inner })}`;
    const field = defOf(type)?.fields[w.field];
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
    return `${start} ${w.op === "between" ? words.join(" and ") : orList(words)}`;
  };
  /** One permission in words: "Write and publish posts and pages they made." */
  const permissionWords = (p: AnyPermission): string => {
    if (!isData(p)) return abilityWords(p);
    if (p.needsApproval)
      return "Ask the person it works for to approve one change to the site's settings at a time.";
    const can = new Set<string>(p.can);
    const kinds = p.tables.filter((table) => !isArea(table));
    const said: string[] = [];
    if (kinds.length) {
      const fields = (p.fields ?? []).filter((name) => name !== published);
      const verbs = [
        // Writing a field includes seeing it, so only the most is said.
        ...(can.has("see") && !(can.has("write") && fields.length) ? ["see"] : []),
        ...(can.has("create") ? ["create"] : []),
        ...(can.has("write") && fields.length ? ["write"] : []),
        ...(p.fields?.includes(published) ? ["publish"] : []),
        ...(can.has("delete") ? ["delete"] : []),
        ...(can.has("share") ? ["share"] : []),
      ];
      const type = kinds[0] ?? "";
      const when = conditionsOf(p.if, broker.types[type]).map((w) => describeCondition(type, w));
      const only = fields.includes(all) ? [] : fields.map((n) => fieldName(type, n));
      const asker = p.asker
        ? conditionsOf(p.asker, defOf(people)).map((w) => describeCondition(people, w))
        : [];
      said.push(
        `${andList(verbs) || "…"} ${andList(kinds.map((t) => typeName(t).toLowerCase()))}${whoseWords(p.whose)}${when.length ? `, only when ${andList(when)}` : ""}${only.length ? `, only these fields: ${andList(only)}` : ""}${asker.length ? `, for someone whose ${andList(asker)}` : ""}`,
      );
    }
    for (const table of p.tables.filter(isArea)) {
      const boxes = boxesIn([{ ...p, tables: [table] }]);
      // Seeing images is part of adding them.
      const most = boxes.filter(
        ([, , box]) => !boxes.some(([, , other]) => other !== box && within(box, other)),
      );
      said.push(
        ...(most.length ? most.map(([, words]) => words) : [`${andList([...can])} ${table}`]),
      );
    }
    const confirm =
      p.confirm === true
        ? ", once they've confirmed it's them with a passkey"
        : p.confirm
          ? `. Changing ${andList(p.confirm.map((n) => fieldName(p.tables[0] ?? "", n)))} asks for a passkey`
          : "";
    const text = andList(said) + confirm;
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  };
  const describeRole = (permissions: readonly AnyPermission[]) =>
    permissions.map(permissionWords).join(" ") || "Nothing yet.";
  const roleHelpOf = (r: { description: string; permissions: readonly AnyPermission[] }) =>
    r.description || describeRole(r.permissions);

  // Every permission of every role someone has, each once, and which role it's from when there are several.
  const accessTable = (s: AccessSummary, who = "they"): Html => {
    if (s.everything)
      return html`<p class="can-all"><strong>Everything.</strong> All content, and also people, plugins, design, settings and backups.</p>`;
    if (!s.roles.length)
      return html`<p class="can-all"><strong>Nothing yet.</strong> ${who === "they" ? "They need" : "It needs"} a role first.</p>`;
    const lines = [...Map.groupBy(s.permissions, (x) => permissionWords(x.permission))];
    return html`${
      lines.length
        ? html`<ul class="can-do">${lines.map(
            ([text, from]) =>
              html`<li>${text}${s.roles.length > 1 ? html` <span class="muted">${andList(from.map((x) => roleName(x.role)))}</span>` : ""}</li>`,
          )}</ul>`
        : html`<p class="can-all"><strong>Nothing yet.</strong> ${who === "they" ? "Their" : "Its"} roles have no permissions.</p>`
    }
      <p class="can-also">Everything else is closed.</p>`;
  };

  // The panel beside a form that says what the ticked roles add up to, before anything is saved.
  // The page script asks for it again at each change; without the script it shows what's saved now.
  const accessPreview = (
    title: string,
    choice: { roles: readonly string[]; teams?: readonly string[] },
  ) =>
    html`<aside class="card can-preview">
      <h2>${title}</h2>
      <div data-access-preview aria-live="polite">${accessTable(broker.access.summary(me(), choice))}</div>
      </aside>`;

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
    permissionWords,
    accessPreview,
  };
}
