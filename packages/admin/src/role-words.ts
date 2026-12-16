import {
  type AccessSummary,
  type Condition,
  conditionOps,
  covers,
  typeName as label,
  typeNames as plural,
  type Role,
  type RoleRule,
  type RuleCondition,
  ruleAllows,
} from "@contentflurry/core";
import type { FieldDef, TypeDef } from "@contentflurry/schema";
import { html } from "hono/html";
import { localTime } from "./dates.ts";
import type { Html } from "./html.ts";
import type { formData } from "./session.ts";
import type { Areas, Frame, Session, SiteWords } from "./tools.ts";

export const roleHelp: Record<string, string> = {
  admin: "Everything, including people, plugins, Claude's permissions, settings and backups.",
  editor: "Write, publish and delete anything, and manage images and redirects.",
  author:
    "Write, publish and delete their own posts and pages, edit and publish ones shared with them, and add images.",
  contributor:
    "Write drafts of their own, and edit ones shared with them, for someone else to publish.",
  viewer: "Read everything, drafts included, without changing anything.",
};
export const levels = [
  ["", "No"],
  ["own", "Their own"],
  ["shared", "Shared with them"],
  ["all", "All"],
] as const;
export const verbs = [
  ["readDrafts", "See drafts"],
  ["write", "Write"],
  ["publish", "Publish"],
  ["delete", "Delete"],
] as const;
export const extras = [
  ["media:write", "Upload and edit images"],
  ["redirects:write", "Manage redirects"],
  ["content:rawHtml", "Use raw HTML blocks"],
  ["members:manage", "Look after members of the public site"],
] as const;
export const levelOf = (perms: readonly string[], verb: string, type: string) =>
  perms.includes(`content:${verb}:*`) || perms.includes(`content:${verb}:${type}`)
    ? "all"
    : perms.includes(`content:${verb}:own`) || perms.includes(`content:${verb}:${type}.own`)
      ? "own"
      : perms.includes(`content:${verb}:shared`) || perms.includes(`content:${verb}:${type}.shared`)
        ? "shared"
        : "";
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
  less: "is less than",
  before: "is before",
  after: "is after",
  between: "is between",
  empty: "is empty",
};
export const andList = (words: string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
const reachWords = { all: "All", shared: "Their own and shared", own: "Their own" } as const;

// One table, the same everywhere: kinds of content down the side, the four steps across.

type Reach = AccessSummary["types"][number]["write"] | "some";
const reachText: Record<Reach, string> = {
  all: "Everyone’s",
  shared: "Own and shared",
  own: "Own only",
  some: "Only some",
  none: "No",
};
export const reachCell = (heading: string, reach: Reach) =>
  html`<td data-label="${heading}"><span class="reach ${reach}"><svg viewBox="0 0 16 16" aria-hidden="true">${
    reach === "none"
      ? html`<path d="M5 8h6" />`
      : html`<circle cx="8" cy="8" r="6" />${
          reach === "some"
            ? html`<circle class="fill" cx="8" cy="8" r="2.2" />`
            : reach === "all"
              ? html`<circle class="fill" cx="8" cy="8" r="6" />`
              : html`<path class="fill" d="M8 2a6 6 0 0 0 0 12z" />`
        }`
  }</svg>${reachText[reach]}</span></td>`;
const extraWords: Record<string, string> = {
  "media:write": "upload and edit images",
  "redirects:write": "manage redirects",
  "content:rawHtml": "use raw HTML blocks",
  "members:manage": "look after members of the public site",
};

// A role's access to one kind of content as a single step, since each step nearly always includes
// the ones before it. Deleting what others made is only for roles that reach everyone's. Anything
// that doesn't fit is "custom", and shows the four choices.
export const steps = [
  ["none", "No access"],
  ["see", "See drafts"],
  ["write", "Write drafts"],
  ["publish", "Write and publish"],
  ["delete", "Write, publish and delete"],
] as const;
export const stepReaches = (step: string, reach: string): string[] => {
  const n = steps.findIndex(([v]) => v === step);
  return verbs.map(([v], i) =>
    i >= n ? "" : v === "delete" && reach === "shared" ? "own" : reach,
  );
};
export const stepOf = (perms: readonly string[], type: string) => {
  const now = verbs.map(([v]) => levelOf(perms, v, type));
  const reach = now[0] || "own";
  const step = steps.find(([v]) => stepReaches(v, reach).join() === now.join());
  return { step: step?.[0] ?? "custom", reach };
};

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
            : f.kind === "enum" || f.kind === "reference"
              ? [raw ?? ""]
              : String(raw ?? "").split(",")
          )
            .map((v) => String(v).trim())
            .filter(Boolean)
        : convert(raw);
  return [{ field: name, op, value } as Condition];
}

export const ruleFrom = (
  type: string,
  def: TypeDef,
  body: ReturnType<typeof formData>,
): RoleRule => {
  const level = (want: string) => Object.keys(def.fields).filter((n) => body[`f_${n}`] === want);
  return {
    type,
    reach: (typeof body.reach === "string" ? body.reach : "own") as RoleRule["reach"],
    where: [
      ...Object.entries(def.fields).flatMap(([n, f]) =>
        conditionOps[f.kind] ? (readCondition(n, f, body) as Condition[]) : [],
      ),
      ...[body.more ?? []].flat().map((w) => JSON.parse(String(w)) as Condition),
    ],
    read: body.every === "read" ? "all" : level("read"),
    edit: body.every === "edit" ? "all" : level("edit"),
    publish: body.publish === "1",
    delete: body.delete === "1",
  };
};
export const listOf = (v: unknown) => [v ?? []].flat().map(String);

/** Roles and rules in plain words (D-077), and the controls that make a rule. */
export function roleWords(admin: Session & Areas & Frame & SiteWords) {
  const { broker, me } = admin;

  // Names and summaries for built-in and custom roles alike.
  const roleName = (r: string) =>
    r.startsWith("custom:")
      ? (broker.customRoles(me()).find((x) => x.id === r)?.name ?? "A deleted role")
      : label(r);
  const roleHelpOf = (r: string) => {
    if (!r.startsWith("custom:")) return roleHelp[r] ?? "";
    const role = broker.customRoles(me()).find((x) => x.id === r);
    return role ? role.description || describeRole(role.permissions, role.rules) : "";
  };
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
    const start = `${fieldName(type, w.field)} ${opWords[w.op]}`;
    if (w.op === "empty") return start;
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
            : String(v),
    );
    return `${start} ${w.op === "between" ? words.join(" and ") : words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : words[0]}`;
  };
  // A "Some" rule as one sentence.
  const describeRule = (r: RoleRule): string => {
    const named = (list: "all" | string[]) =>
      list === "all" ? "every field" : andList(list.map((n) => fieldName(r.type, n)));
    const readOnly = r.read === "all" ? r.read : r.read.filter((n) => !covers(r.edit, n));
    const can = [
      r.edit.length ? `change ${named(r.edit)}` : "",
      r.edit !== "all" && readOnly.length ? `see ${named(readOnly)}` : "",
      r.publish ? "publish" : "",
      r.delete ? "move to trash" : "",
    ].filter(Boolean);
    const when = r.where.length
      ? `, only when ${andList(r.where.map((w) => describeCondition(r.type, w)))}`
      : "";
    const items = typeName(r.type);
    const start =
      r.reach === "all" && when ? items : `${reachWords[r.reach]} ${items.toLowerCase()}`;
    return `${start}${when}: can ${andList(can) || "see the title"}.`;
  };
  // "Tags: write, publish and delete, everyone's." Kinds that work the same way are named together.
  const describeRole = (perms: readonly string[], rules: readonly RoleRule[] = []) => {
    const whose: Record<string, string> = {
      all: "everyone’s",
      shared: "their own and shared",
      own: "only their own",
    };
    const said = Map.groupBy(roleTypes(), ([t]) => {
      const { step, reach } = stepOf(perms, t);
      if (step === "none") return "";
      if (step !== "custom")
        return `${steps.find(([v]) => v === step)?.[1].toLowerCase()}, ${whose[reach]}`;
      return verbs
        .flatMap(([v, l]) => {
          const now = levelOf(perms, v, t);
          return now ? [`${l.toLowerCase()} (${whose[now]})`] : [];
        })
        .join(", ");
    });
    said.delete("");
    const parts = [...said].map(
      ([what, types]) => `${andList(types.map(([, n], i) => (i ? n.toLowerCase() : n)))}: ${what}.`,
    );
    const all = [...parts, ...rules.map(describeRule)];
    return all.length ? all.join(" ") : "Can read the site and see images.";
  };

  // Kinds of content that work the same way share a row, so most people's access is one or two rows.
  const accessTable = (s: AccessSummary, who = "they"): Html => {
    if (s.everything)
      return html`<p class="can-all"><strong>Everything.</strong> All content, and also people, plugins, design, settings and backups.</p>`;
    if (!s.roles.length)
      return html`<p class="can-all"><strong>Nothing yet.</strong> ${who === "they" ? "They need" : "It needs"} a role first.</p>`;
    // Where only a "some" rule opens a step, the table says so rather than "No".
    const reachOf = (t: (typeof s.types)[number], verb: (typeof verbs)[number][0]): Reach =>
      t[verb] === "none" && t.rules.some((r) => ruleAllows(r, verb)) ? "some" : t[verb];
    const rows = [
      ...Map.groupBy(s.types, (t) => verbs.map(([v]) => reachOf(t, v)).join()).values(),
    ];
    const names = (types: typeof s.types) =>
      rows.length === 1
        ? "All content"
        : andList(types.map((t, i) => (i ? typeName(t.type).toLowerCase() : typeName(t.type))));
    const rules = s.types.flatMap((t) => t.rules);
    return html`<table class="can">
        <thead><tr><th scope="col">Content</th>${verbs.map(([, l]) => html`<th scope="col">${l}</th>`)}</tr></thead>
        <tbody>${rows.map(
          (types) =>
            html`<tr><th scope="row">${names(types)}</th>${verbs.map(([v, l]) => reachCell(l, types[0] ? reachOf(types[0], v) : "none"))}</tr>`,
        )}</tbody>
      </table>
      ${rules.length ? html`<p class="can-also"><strong>Only some items or fields:</strong></p><ul class="can-rules">${rules.map((r) => html`<li>${describeRule(r)}</li>`)}</ul>` : ""}
      <p class="can-also">${s.also.length ? `Can also ${andList(s.also.map((x) => extraWords[x] ?? x))}. ` : ""}Can’t manage people, plugins or settings.</p>`;
  };

  // The panel beside a form that says what the ticked roles add up to, before anything is saved.
  // The page script asks for it again at each change; without the script it shows what's saved now.
  const accessPreview = (
    title: string,
    choice: { roles: readonly Role[]; groups?: readonly string[] },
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
    const pick = f.kind === "reference" || f.kind === "enum";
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
      f.kind === "enum"
        ? f.values.map((v) => ({ id: v, name: v }))
        : f.kind === "reference"
          ? broker.choices(me(), f.to).sort((a, b) => a.name.localeCompare(b.name))
          : [];
    // A choice that's gone stays listed, so saving this page doesn't quietly drop it.
    const gone = values.filter((v) => pick && !counted && !options.some((o) => o.id === v));
    return html`<div class="condition"><span class="label">${title}</span>
      ${
        f.kind === "boolean"
          ? html`<select name="${pre}op_${name}" aria-label="${title}"><option value="">${none}</option><option value="yes" ${now && values[0] === true ? "selected" : ""}>is yes</option><option value="no" ${now && values[0] === false ? "selected" : ""}>is no</option></select>`
          : html`<select name="${pre}op_${name}" aria-label="${title}"><option value="">${none}</option>${ops.map((o) => html`<option value="${o}" ${o === op ? "selected" : ""}>${opWords[o]}</option>`)}</select>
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
    accessTable,
    roleTypes,
    fieldName,
    conditionInput,
    describeRole,
    describeRule,
    describeCondition,
    accessPreview,
  };
}
