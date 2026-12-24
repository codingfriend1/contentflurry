import {
  type Abilities,
  type Ability,
  type AbilityPermission,
  all,
  type Can,
  type Conditions,
  cans,
  type DataPermission,
  days,
  type Field,
  isAbility,
  type LimitKind,
  type Limits,
  linkOf,
  listed,
  type Operation,
  type Permission,
  published,
  type Table,
  testsFor,
  told,
  type Whose,
} from "@contentflurry/authorization";
import type { Plain, Test } from "@contentflurry/query/compare";

/**
 * Whether a permission is written the way a role keeps it: every part there, and each naming tables,
 * fields, teams, abilities and limits that exist. The roles collection checks each one before it's
 * saved. Whether someone may give it is the authorization library's question, not this one.
 */

const testsIn = (wanted: Plain | Test): [string, unknown][] =>
  typeof wanted === "object" && wanted !== null ? Object.entries(wanted) : [["is", wanted]];

const fieldOf = (def: Table | undefined, name: string) =>
  def && Object.hasOwn(def.fields, name) ? def.fields[name] : undefined;

const parts = ["can", "tables", "fields", "whose", "if", "asker", "needsApproval", "confirm"];

/** What a permission is checked against. */
export interface World {
  types: Readonly<Record<string, Table>>;
  /** What isn't a table, with what a role can open on each, as a whole. */
  areas?: Readonly<Record<string, readonly Operation[]>>;
  /** What no saved role can hold, so no role can give itself more. */
  reserved?: readonly string[];
  teams: readonly { kind: string; name: string }[];
  /** What the role is already about. Content that's gone, like a removed plugin's, may stay for when it's back. */
  had?: readonly string[];
  /** The fields people have, for `asker`. */
  people?: Table;
  /** What a permission with `needsApproval` can be about, reserved or not. */
  approvable?: readonly string[];
  /** What can be done that isn't data, and what each can be limited by. */
  abilities?: Abilities;
}

/** Why a permission can't be saved, in words that finish "it can't be saved, because", or null. */
export function problem(
  given: Permission,
  { types, teams, had, areas = {}, reserved = [], people, approvable = [], abilities = {} }: World,
): string | null {
  if (isAbility(given)) {
    const asker = askerProblem(given.asker, people);
    return asker ?? abilityProblem(given, abilities, types);
  }
  const p = given;
  const extra = Object.keys(p).find((key) => !parts.includes(key));
  if (extra) return `a permission has no part called ${extra}`;
  if (p.needsApproval !== undefined) return approvalProblem(p, approvable);
  const can = p.can as readonly Can[];
  const { tables, fields, whose } = p;
  if (![can, tables].every((list) => Array.isArray(list) && list.length))
    return "each permission needs something to do, and something to do it to";
  const unknown = can.find((word) => !cans.includes(word));
  if (unknown) return `nobody can “${unknown}”. Use ${cans.join(", ")}`;
  const named = can.includes("see") || can.includes("write");
  if (named && !fields?.length) return "it has to say which fields, even when that's all of them";
  if (!named && fields) return "only seeing and writing are about fields";
  if (fields?.includes(published) && !can.includes("write"))
    return "publishing is writing the field “published”, so it needs “write” too";
  const conditions = p.if === true ? {} : p.if;
  if (
    typeof conditions !== "object" ||
    conditions === null ||
    (p.if !== true && !Object.keys(conditions).length)
  )
    return "it has to say when, even when that's always";
  if (Object.keys(conditions).length > 10) return "it has more than 10 conditions";
  const { published: live, ...rest } = conditions;
  if (live !== undefined && typeof live !== "boolean")
    return "whether something is published is yes or no";
  if (live !== undefined && fields?.includes(published))
    return "it can't change whether something is published and also depend on it, since that has to be so before and after. Leave one of the two out";
  const who = whoseProblem(whose, teams);
  if (who) return who;
  const asker = askerProblem(p.asker, people);
  if (asker) return asker;
  if (p.confirm !== undefined && p.confirm !== true) {
    if (!Array.isArray(p.confirm) || !p.confirm.length)
      return "asking for a passkey is yes, or a list of fields";
    if (!can.includes("write")) return "asking for a passkey before changing a field needs “write”";
    const unopened = p.confirm.find((name) => !fields?.includes(name) && !fields?.includes(all));
    if (unopened) return `it asks for a passkey before changing ${unopened}, which it doesn't open`;
  }
  for (const table of tables) {
    if (table === all || reserved.includes(table))
      return `only the Owner and Manager can have ${table}`;
    const area: readonly Operation[] | undefined = Object.hasOwn(areas, table)
      ? areas[table]
      : undefined;
    const def = Object.hasOwn(types, table) ? types[table] : undefined;
    if (!area && !def && had?.includes(table)) continue;
    if (!area && !def) return `there's no table called ${table}`;
    if (area) {
      const ops: Operation[] = [
        ...can.filter((word) => word !== "write" || fields?.includes(all)),
        ...(fields?.includes(published) ? (["publish"] as const) : []),
      ];
      const wrong = ops.find((op) => !area.includes(op));
      if (wrong) return `${table} can't be opened to “${wrong}”. Use ${area.join(", ")}`;
      const some = fields?.some((name) => name !== all && name !== published);
      // Nobody else's image can be deleted by mistake when a role is only about someone's own.
      const each = table === "images" && ops.every((op) => op === "delete");
      if ((whose !== "any" && !each) || p.if !== true || some)
        return `${table} can only be opened as a whole`;
      continue;
    }
    const missing = fields?.find(
      (name) => name !== all && name !== published && !fieldOf(def, name),
    );
    if (missing) return `${table} has no field called ${missing}`;
    const why = conditionsProblem(rest, table, types);
    if (why) return why;
  }
  return null;
}

/** Why conditions on a table's records can't be used, in words that finish “it can't be saved, because”, or null. */
export function conditionsProblem(
  conditions: Conditions,
  table: string,
  types: World["types"],
): string | null {
  const def = Object.hasOwn(types, table) ? types[table] : undefined;
  for (const [name, wanted] of Object.entries(conditions)) {
    const link = linkOf(name);
    if (!link && name.includes(".")) return `a condition can only follow one link, not ${name}`;
    const via = link && fieldOf(def, link[0]);
    if (link && (via?.kind !== "reference" || !via.to))
      return `${link[0]} isn't a field of ${table} that links to something`;
    if (via?.many)
      return `${link?.[0]} links to several, so there's no one ${link?.[1]} to look at`;
    // A link to one of several types: each has to have the field, since the item can be any of them.
    const targets = link ? (typeof via?.to === "string" ? [via.to] : (via?.to ?? [])) : [table];
    for (const to of targets) {
      const field = link
        ? fieldOf(Object.hasOwn(types, to) ? types[to] : undefined, link[1])
        : fieldOf(def, name);
      if (!field)
        return link
          ? `${to} has no field called ${link[1]}`
          : `${table} has no field called ${name}`;
      const why = testProblem(wanted, field);
      if (why) return `the condition on ${name} ${why}`;
    }
  }
  return null;
}

/** A permission to ask for approval is about whole tables, one change at a time. */
function approvalProblem(p: DataPermission, approvable: readonly string[]): string | null {
  if (p.needsApproval !== true) return "needsApproval is true, or left out";
  const wrong = p.tables.find((table) => !approvable.includes(table));
  if (wrong || !p.tables.length)
    return approvable.length
      ? `asking for approval is only for ${approvable.join(" and ")}, not ${wrong ?? "nothing"}`
      : "nothing here can be asked for";
  const can = p.can as readonly Can[];
  if (can.length !== 1 || can[0] !== "write" || p.fields?.join() !== all)
    return "asking for approval is for writing all its fields, as one change";
  if (p.whose !== "any" || p.if !== true || p.asker)
    return "asking for approval is for any change, with whose any and if true";
  return null;
}

function askerProblem(asker: Permission["asker"], people: Table | undefined): string | null {
  if (asker === undefined) return null;
  if (typeof asker !== "object" || asker === null || !Object.keys(asker).length)
    return "`asker` needs at least one field, or leave it out";
  for (const [name, wanted] of Object.entries(asker)) {
    const field = fieldOf(people, name);
    if (!field) return `people have no field called ${name}`;
    if (field.self)
      return `people can change their own ${name}, so a permission can't depend on it`;
    const why = testProblem(wanted, field);
    if (why) return `the condition on their ${name} ${why}`;
  }
  return null;
}

function whoseProblem(whose: Whose, teams: World["teams"]): string | null {
  if (["own", "shared", "any"].includes(whose as string)) return null;
  const wanted = typeof whose === "object" && whose !== null ? Object.entries(whose) : [];
  if (!wanted.length) return "it has to say whose records, even when that's any";
  for (const [kind, names] of wanted) {
    const list = typeof names === "string" ? [names] : names?.$in;
    if (!Array.isArray(list) || !list.length) return `it doesn't say which ${kind}`;
    const gone = list.find((name) => !teams.some((g) => g.kind === kind && g.name === name));
    if (gone !== undefined) return `there's no ${kind} called ${gone}`;
  }
  return null;
}

export function testProblem(wanted: Plain | Test, field: Field): string | null {
  const tests = testsIn(wanted);
  if (!tests.length) return "needs a value";
  const fits = (v: unknown) =>
    field.kind === "number"
      ? typeof v === "number" && Number.isFinite(v)
      : field.kind === "boolean"
        ? typeof v === "boolean"
        : field.kind === "datetime"
          ? typeof v === "string" && !Number.isNaN(Date.parse(v))
          : typeof v === "string" &&
            v !== "" &&
            (field.kind !== "choice" || Object.hasOwn(field.choices ?? {}, v));
  for (const [test, value] of tests) {
    if (!(testsFor[field.kind] as readonly string[] | undefined)?.includes(test))
      return "can't be compared that way";
    if (test === "$exists") {
      if (typeof value !== "boolean") return "needs a value";
      continue;
    }
    if ((test === "$in") !== Array.isArray(value)) return "needs a value";
    const values = listed(value);
    if (!values.length) return "needs a value";
    if (!values.every(fits)) return "needs a value that fits the field";
  }
  return null;
}

const abilityParts = ["can", "abilities", "limits", "asker"];
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: unknown) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isMoney = (v: unknown): v is { amount: number; currency: string } =>
  typeof v === "object" &&
  v !== null &&
  Object.keys(v).length === 2 &&
  typeof (v as { amount: unknown }).amount === "number" &&
  (v as { amount: number }).amount > 0 &&
  /^[A-Z]{3}$/.test(String((v as { currency: unknown }).currency));

/**
 * Why a permission for abilities can't be saved, in words that finish “it can't be saved, because”, or
 * null. Abilities that take different limits go in permissions of their own.
 */
export function abilityProblem(
  p: AbilityPermission,
  described: Abilities,
  types: World["types"] = {},
): string | null {
  const extra = Object.keys(p).find((key) => !abilityParts.includes(key));
  if (extra) return `a permission for abilities has no part called ${extra}`;
  if (!Array.isArray(p.abilities) || !p.abilities.length) return "it has to say which abilities";
  const defs: Ability[] = [];
  for (const name of p.abilities) {
    if (name === all) return "only the Owner and Manager can do everything";
    const def = Object.hasOwn(described, name) ? described[name] : undefined;
    if (!def) return `there's no ability called ${name}`;
    if (def.reserved) return `only the Owner and Manager can ${def.says}`;
    defs.push(def);
  }
  const [first] = defs;
  if (!first) return "it has to say which abilities";
  const takes = [...first.takes].sort().join();
  if (defs.some((def) => [...def.takes].sort().join() !== takes))
    return "abilities that take different limits go in permissions of their own";
  const limits = p.limits;
  if (typeof limits !== "object" || limits === null) return "it has to say its limits";
  const unknown = Object.keys(limits).find((key) => !first.takes.includes(key as LimitKind));
  if (unknown) return `${p.abilities.join(", ")} can't be limited by ${unknown}`;
  const missing = first.takes.find((kind) => limits[kind] === undefined);
  if (missing) return `it has to say ${missing}, even when that's any`;
  for (const def of defs) {
    const why = limitsProblem(limits, def);
    if (why) return why;
    if (limits.if !== undefined && limits.if !== true) {
      if (!def.about) return `${def.says} isn't about a record, so it can't have conditions`;
      if (typeof limits.if !== "object" || limits.if === null || !Object.keys(limits.if).length)
        return "`if` is true, or conditions";
      const on = conditionsProblem(limits.if, def.about, types);
      if (on) return on;
    }
  }
  return null;
}

function limitsProblem(limits: Limits, def: Ability): string | null {
  const { to } = limits;
  if (to !== undefined && to !== "any") {
    if (to === "self") {
      if (!def.to?.self) return `${def.says} can't be limited to themselves`;
    } else if (typeof to !== "object" || to === null || Object.keys(to).length !== 1) {
      return "`to` is any, self, or one list";
    } else {
      const [kind, list] = Object.entries(to)[0] as [string, unknown];
      if (!Array.isArray(list) || !list.length) return `it has to say which ${kind}`;
      const known =
        kind === "audience"
          ? def.to?.audiences
          : kind === "record"
            ? def.to?.records
            : kind === "addresses" && def.to?.addresses
              ? null
              : undefined;
      if (known === undefined) return `${def.says} can't be limited by ${kind}`;
      if (known) {
        const wrong = list.find((name) => !known.includes(name));
        if (wrong !== undefined) return `there's no ${kind} called ${wrong}`;
      } else {
        const wrong = list.find((a) => URL.parse(String(a))?.protocol !== "https:");
        if (wrong !== undefined) return `${wrong} isn't an https address`;
      }
    }
  }
  for (const [kind, names] of [
    ["for", def.purposes],
    ["carries", def.data],
  ] as const) {
    const value = limits[kind];
    if (value === undefined || value === "any") continue;
    if (!Array.isArray(value) || !value.length) return `\`${kind}\` is any, or a list`;
    const wrong = value.find((name) => !Object.hasOwn(names ?? {}, name));
    if (wrong !== undefined)
      return kind === "for"
        ? `there's no purpose called ${wrong}`
        : `there's no data called ${wrong}`;
  }
  const { most } = limits;
  if (most !== undefined && most !== "any") {
    if (!Array.isArray(most) || !most.length) return "`most` is any, or a list of caps";
    for (const cap of most) {
      const counted = typeof cap.count === "number";
      if (counted === isMoney({ amount: cap.amount, currency: cap.currency }))
        return "a cap is a count, or an amount with a currency";
      if (counted && (!Number.isInteger(cap.count) || cap.count < 1))
        return "a count is a whole number above 0";
      if (!["each", "hour", "day", "month"].includes(cap.per))
        return "a cap is per each, hour, day or month";
      if ((cap.per === "each") !== (cap.each === undefined))
        return "a cap over time says whether it counts each person or the whole app";
      if (cap.each !== undefined && cap.each !== "person" && cap.each !== "app")
        return "a cap counts each person or the whole app";
    }
  }
  const { when } = limits;
  if (when !== undefined && when !== "any") {
    if (typeof when !== "object" || when === null || !Object.keys(when).length)
      return "`when` is any, or days, hours, from and until";
    if (when.days && (!when.days.length || when.days.some((d) => !days.includes(d))))
      return `days are ${days.join(", ")}`;
    if (
      when.hours &&
      !(when.hours.length === 2 && when.hours.every(isTime) && when.hours[0] < when.hours[1])
    )
      return "hours are a start and an end, such as 08:00 and 18:00";
    if ((when.from && !isDate(when.from)) || (when.until && !isDate(when.until)))
      return "dates are written like 2027-03-31";
    if (when.from && when.until && when.from > when.until) return "it ends before it starts";
  }
  const { confirm } = limits;
  if (
    confirm !== undefined &&
    confirm !== "none" &&
    confirm !== "passkey" &&
    !(
      typeof confirm === "object" &&
      confirm?.secondPerson === true &&
      (confirm.above === undefined || isMoney(confirm.above))
    )
  )
    return "`confirm` is none, passkey, or a second person";
  if (
    limits.tell !== undefined &&
    (!Array.isArray(limits.tell) || limits.tell.some((t) => !told.includes(t)))
  )
    return `\`tell\` is a list of ${told.join(", ")}`;
  return null;
}
