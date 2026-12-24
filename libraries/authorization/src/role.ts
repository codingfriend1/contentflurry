import type { Plain, Test } from "@contentflurry/query/compare";
import { type Abilities, type AbilityPermission, abilityProblem, isAbility } from "./abilities.ts";

/**
 * Who can do what. Everything is closed until a permission in a role opens it, and a role is a list
 * of permissions and nothing else:
 *
 *     role("Writer", [
 *       {
 *         can: ["see", "create", "write"],
 *         tables: ["posts"],
 *         fields: ["all"],
 *         whose: "shared",
 *         if: true,
 *       },
 *     ])
 *
 * Every part is always written out, so nobody has to know what leaving one out would mean.
 * Permissions only add to each other, so their order never matters. They're plain data: what's
 * written here is what the database keeps and what the admin's form edits.
 */
export type Permission = DataPermission | AbilityPermission;

/** A permission about data: which records, which fields, and what may be done to them. */
export type DataPermission = {
  /** Kinds of content by their id, such as `posts`, or parts of the site (`areas`). */
  tables: readonly string[];
  whose: Whose;
  if: If;
  /**
   * What has to be so about whoever asks, in fields the site sets for them: `{ plan: "paid" }`. The one
   * part that can be left out, which means anyone. A field they can change themselves never counts.
   */
  asker?: Conditions;
  /**
   * Opens nothing by itself: whoever holds it may ask a person for one change of this kind, which the
   * person approves, change by change. Only for the tables in `World.approvable`.
   */
  needsApproval?: true;
  /**
   * Ask for a passkey used in the last few minutes first: before anything it opens (`true`), or before
   * changing these fields.
   */
  confirm?: true | readonly string[];
} & (
  | { can: readonly Exclude<Can, "see" | "write">[]; fields?: never }
  /** Which fields to see or write: some by name, or `all`. `published` always has to be named. */
  | { can: readonly Can[]; fields: readonly string[] }
);

/** Writing the field `published` puts a record live, or takes it down. */
export const cans = ["see", "create", "write", "delete", "share"] as const;
export type Can = (typeof cans)[number];

/**
 * Who made the record: them, them or someone who shared it with them, or anyone. Or someone in a
 * team, by what kind of team it is: `{ team: "Team A" }`. Several must all be so.
 */
export type Whose = "own" | "shared" | "any" | InTeams;
export type InTeams = Readonly<Record<string, string | { $in: readonly string[] }>>;

/** What has to be so about the record, before and after a change. `true` is always. */
export type If = true | Conditions;
/**
 * Fields of the record, and `published`: whether it's live. Several must all be so. A field of a record
 * it links to is written with a dot, `post.allowComments`, one step and only through a link to one.
 */
export type Conditions = Readonly<Record<string, Plain | Test>>;

/**
 * What the site asks before doing something. It's what a permission can open, with two short names:
 * `publish` is writing the field `published`, and `read` is seeing what's live.
 */
export type Operation = Can | "publish" | "read";

/** A field, as far as conditions need to know it. */
export interface Field {
  kind: string;
  /** What a `choice` can be. */
  choices?: Readonly<Record<string, unknown>>;
  /** Which table a `reference` links to, and whether to several records. */
  to?: string | readonly string[];
  many?: boolean;
  /** For a person's field: they can change it themselves, so no permission may depend on it. */
  self?: boolean;
}
/** A table, as far as permissions need to know it. */
export interface Table {
  fields: Readonly<Record<string, Field>>;
}

/** Every table there is, or every field except `published`. */
export const all = "all";
export const published = "published";

export interface RoleDef {
  name: string;
  permissions: readonly Permission[];
}
export const role = (name: string, permissions: readonly Permission[]): RoleDef => ({
  name,
  permissions,
});

/** Someone asking, with the permissions of all their roles. */
export interface Who {
  id: string;
  permissions: readonly Permission[];
  /** Their fields, for a permission's `asker`, with what each field is. Without them, none fits. */
  fields?: Readonly<Record<string, unknown>>;
  people?: Table;
}

/** Whether a permission's `asker` fits them. A field they can change themselves never does. */
export const fitsAsker = (p: Permission, who: Who): boolean =>
  p.asker === undefined ||
  (who.fields !== undefined &&
    Object.keys(p.asker).every((name) => !fieldOf(who.people, name)?.self) &&
    matches(p.asker, who.fields, who.people));

/** A record, as far as it's known. What isn't known is never assumed to fit. */
export interface Facts {
  /** Who made it: a person, and the AI agent that did it for them, if one did. */
  by?: readonly string[] | undefined;
  sharedWith?: readonly string[] | undefined;
  /** The teams of the person who made it. */
  teams?: readonly { kind: string; name: string }[];
  /** Whether it's live. */
  published?: boolean;
  data?: Readonly<Record<string, unknown>> | undefined;
  /**
   * The record that a link in `data` points to, with its table, for a condition such as
   * `post.allowComments`. Undefined when there's none, or it isn't one that conditions can look at.
   */
  linked?: (field: string) => Linked | undefined;
}

export interface Linked {
  data: Readonly<Record<string, unknown>>;
  def: Table | undefined;
}

/** A condition's field split at its dot: `post.allowComments` is `allowComments` of what `post` links to. */
export const linkOf = (name: string): [link: string, field: string] | null => {
  const [link, field, ...more] = name.split(".");
  return link && field && !more.length ? [link, field] : null;
};

export const listed = <T>(x: T | readonly T[]): readonly T[] => (Array.isArray(x) ? x : [x as T]);

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

/**
 * What each kind of field can be compared with. Anything else can't be in an `if`: `$ne` would open
 * what nobody named.
 */
export const testsFor: Readonly<Record<string, readonly ("is" | keyof Test)[]>> = {
  text: ["is", "$in", "$exists"],
  slug: ["is", "$in", "$exists"],
  url: ["is", "$in", "$exists"],
  choice: ["is", "$in", "$exists"],
  reference: ["is", "$in", "$exists"],
  boolean: ["is"],
  number: ["is", "$in", "$gt", "$gte", "$lt", "$lte", "$exists"],
  datetime: ["$gt", "$gte", "$lt", "$lte", "$exists"],
};

const testsIn = (wanted: Plain | Test): [string, unknown][] =>
  typeof wanted === "object" && wanted !== null ? Object.entries(wanted) : [["is", wanted]];

const fieldOf = (def: Table | undefined, name: string) =>
  def && Object.hasOwn(def.fields, name) ? def.fields[name] : undefined;

/** Whether data matches. Anything it doesn't understand is a no, never a yes. */
export function matches(
  conditions: Conditions,
  data: Readonly<Record<string, unknown>>,
  def: Table | undefined,
  linked?: Facts["linked"],
): boolean {
  return Object.entries(conditions).every(([name, wanted]) => {
    const link = linkOf(name);
    if (link) {
      const [via, inner] = link;
      const field = fieldOf(def, via);
      if (field?.kind !== "reference" || field.many) return false;
      const other = linked?.(via);
      return other !== undefined && matches({ [inner]: wanted }, other.data, other.def);
    }
    const field = fieldOf(def, name);
    const tests = testsIn(wanted);
    if (!field || !tests.length) return false;
    const value = data[name];
    // Dates are compared as moments, because the same one can be written in several time zones.
    const amount = (v: unknown) =>
      field.kind === "datetime" ? Date.parse(String(v)) : typeof v === "number" ? v : Number.NaN;
    return tests.every(([test, than]) => {
      if (!(testsFor[field.kind] as readonly string[] | undefined)?.includes(test)) return false;
      if (test === "$exists") return than === !isEmpty(value);
      if (field.kind === "boolean") return (value ?? false) === than;
      if (isEmpty(value)) return false;
      const values = listed(value);
      if (test === "is") return values.includes(than);
      if (test === "$in") return Array.isArray(than) && values.some((v) => than.includes(v));
      const [is, other] = [amount(value), amount(than)];
      if (test === "$gt") return is > other;
      if (test === "$gte") return is >= other;
      if (test === "$lt") return is < other;
      return test === "$lte" && is <= other;
    });
  });
}

/** Whether it only opens what's live, and never changes that are still waiting. */
const onlyLive = (p: DataPermission) => p.if !== true && p.if.published === true;

function says(p: DataPermission, op: Operation): boolean {
  const can = (word: Can) => (p.can as readonly Can[]).includes(word);
  switch (op) {
    case "write":
      return can("write") && Boolean(p.fields?.some((name) => name !== published));
    case "publish":
      return can("write") && Boolean(p.fields?.includes(published));
    // Doing something to a record starts with seeing it, and seeing it includes what's live.
    case "see":
      return can("write") || can("delete") || can("share") || (can("see") && !onlyLive(p));
    case "read":
      return can("see") || can("write") || can("delete") || can("share");
    default:
      return can(op);
  }
}
const reaches = (p: DataPermission, table: string) =>
  p.tables.includes(table) || p.tables.includes(all);

/** The permissions that could open something in this table, whichever record it turns out to be. */
/** The permissions that open this. One that needs approval never does by itself. */
export const about = (who: Who, op: Operation, table: string): DataPermission[] =>
  who.permissions.filter(
    (p): p is DataPermission =>
      isData(p) && !p.needsApproval && says(p, op) && reaches(p, table) && fitsAsker(p, who),
  );

/** Whether a permission is about data, not an ability. */
export const isData = (p: Permission): p is DataPermission => !isAbility(p);

function made(whose: Whose, who: Who, record: Facts): boolean {
  if (whose === "any") return true;
  if (typeof whose === "object")
    return Object.entries(whose).every(([kind, names]) =>
      record.teams?.some(
        (g) =>
          g.kind === kind && (typeof names === "string" ? [names] : names.$in).includes(g.name),
      ),
    );
  return Boolean(
    record.by?.includes(who.id) || (whose === "shared" && record.sharedWith?.includes(who.id)),
  );
}

function fits(conditions: If, op: Operation, record: Facts, def: Table | undefined): boolean {
  if (conditions === true) return true;
  const { published: live, ...rest } = conditions;
  // Asking for what's live, it is.
  if (live !== undefined && (op === "read" ? true : record.published) !== live) return false;
  return (
    !Object.keys(rest).length ||
    (record.data !== undefined && matches(rest, record.data, def, record.linked))
  );
}

/**
 * The permissions that open this record. Single records, lists and fields all ask this one question,
 * so they can't disagree.
 */
export const opening = (
  who: Who,
  op: Operation,
  table: string,
  record: Facts,
  def: Table | undefined,
): DataPermission[] =>
  about(who, op, table).filter((p) => made(p.whose, who, record) && fits(p.if, op, record, def));

/**
 * Whether doing this needs a passkey used in the last few minutes: every permission that opens it asks.
 * One that opens it without asking is enough, as roles only add.
 */
export function asksToConfirm(
  who: Who,
  op: Operation,
  table: string,
  record: Facts,
  def: Table | undefined,
  changed: readonly string[] = [],
): boolean {
  const open = opening(who, op, table, record, def);
  return (
    open.length > 0 &&
    open.every(
      ({ confirm }) =>
        confirm === true ||
        (confirm !== undefined && changed.some((name) => confirm.includes(name))),
    )
  );
}

/** Whether they can do this to the record. Without one, to every record there is. */
export const may = (
  who: Who,
  op: Operation,
  table: string,
  record?: Facts,
  def?: Table,
): boolean =>
  record
    ? opening(who, op, table, record, def).length > 0
    : about(who, op, table).some((p) => p.whose === "any" && fits(p.if, op, {}, def));

export type Fields = "all" | readonly string[];
export const covers = (fields: Fields, name: string): boolean =>
  fields === "all" || fields.includes(name);

/**
 * The fields these permissions open. Publishing or deleting a record doesn't reveal what's hidden in it.
 * `all` is every field but the ones in `named`, which a permission has to name (D-228).
 */
export function fieldsIn(
  permissions: readonly Permission[],
  op: "see" | "write",
  { every = [], named = [] }: { every?: readonly string[]; named?: readonly string[] } = {},
): Fields {
  const names = permissions
    .filter(isData)
    .filter((p) => (p.can as readonly Can[]).some((can) => can === "write" || can === op))
    .flatMap((p) => p.fields ?? []);
  if (names.includes(all) && !named.length) return "all";
  const open = names.includes(all) ? every.filter((name) => !named.includes(name)) : [];
  return [...new Set([...open, ...names])].filter((name) => name !== published && name !== all);
}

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

/** A permission after a team it names was renamed, or deleted (`null`). Without any team left, it goes too. */
export function withTeam(
  p: Permission,
  { kind, name }: { kind: string; name: string },
  now: string | null,
): Permission | null {
  if (!isData(p) || typeof p.whose === "string" || !Object.hasOwn(p.whose, kind)) return p;
  const wanted = p.whose[kind] ?? "";
  const names = typeof wanted === "string" ? [wanted] : wanted.$in;
  if (!names.includes(name)) return p;
  const next = names.flatMap((n) => (n !== name ? [n] : now === null ? [] : [now]));
  const [first] = next;
  if (first === undefined) return null;
  return { ...p, whose: { ...p.whose, [kind]: next.length > 1 ? { $in: next } : first } };
}

/** Whether `one` is about no more than `other`: it says the same, and may say more. */
const narrows = (one: If, other: If): boolean =>
  other === true ||
  (one !== true &&
    Object.entries(other).every(
      ([name, wanted]) =>
        Object.hasOwn(one, name) && JSON.stringify(one[name]) === JSON.stringify(wanted),
    ));

/** Whether `other` already opens everything that `p` does. */
export function within(p: Permission, other: Permission): boolean {
  if (!isData(p) || !isData(other)) return JSON.stringify(p) === JSON.stringify(other);
  const can = other.can as readonly Can[];
  const fields = other.fields ?? [];
  const reach = ["own", "shared", "any"];
  return (
    (p.can as readonly Can[]).every(
      (word) => can.includes(word) || (word === "see" && can.includes("write")),
    ) &&
    p.tables.every((table) => reaches(other, table)) &&
    (p.fields ?? []).every(
      (name) => fields.includes(name) || (name !== published && fields.includes(all)),
    ) &&
    (other.whose === "any" ||
      JSON.stringify(p.whose) === JSON.stringify(other.whose) ||
      (typeof p.whose === "string" &&
        typeof other.whose === "string" &&
        reach.indexOf(p.whose) <= reach.indexOf(other.whose))) &&
    narrows(p.if, other.if) &&
    narrows(p.asker ?? true, other.asker ?? true)
  );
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
