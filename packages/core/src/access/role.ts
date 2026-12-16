import type { FieldDef, TypeDef } from "@contentflurry/schema";

/**
 * Who can do what. Everything is closed until a sentence in a role opens it, and a role is a list of
 * sentences and nothing else:
 *
 *     role("Writer", [
 *       { can: ["see", "write"], on: "post", whose: "shared" },
 *       { can: ["see", "write"], on: "images" },
 *     ])
 *
 * Sentences only add to each other, so their order never matters. They're plain data: what's written
 * here is what the database keeps and what the admin's form edits.
 */
export interface Sentence {
  can: Verb | readonly Verb[];
  /** Kinds of content by their id, such as `post`, or one of `areas`. */
  on: string | readonly string[];
  /** Only what they made, or also what's shared with them. Left out: anyone's. */
  whose?: "own" | "shared";
  /** Only items that match all of this, both before and after a change. */
  where?: Where;
  /** Only these fields. Left out: every field, also ones added later. */
  fields?: readonly string[];
}

/** What can be opened on a kind of content. `read` is what's live, which `see` adds drafts to. */
export const contentVerbs = ["read", "see", "write", "publish", "delete"] as const;
export type Verb = (typeof contentVerbs)[number] | "manage" | "suggest" | "open" | "send";

/** The parts of a site that aren't kinds of content, with what a role can open on each. */
export const areas = {
  // Publishing an image lets anyone open it, also before a live page shows it.
  images: ["see", "write", "publish", "delete"],
  html: ["write"],
  redirects: ["manage"],
  comments: ["manage"],
  members: ["manage"],
  themes: ["suggest", "manage"],
  plugins: ["suggest"],
  // For Claude: opening the admin for the owner it works for.
  admin: ["open"],
} as const satisfies Record<string, readonly Verb[]>;

/**
 * What only the Owner and Manager have: no saved role can hold it, so no role can give itself more.
 * `site` is the site's own settings page.
 */
export const reserved = ["people", "settings", "site", "backups", "activity"] as const;
export const everything = "everything";

/**
 * Why a kind of content can't be called this, or null. Sentences name kinds of content and parts of
 * the site in the same place, so a kind named like a part would open that part as well.
 */
export function kindNameProblem(name: string): string | null {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) return "type names are lower_snake_case";
  const parts = [...Object.keys(areas), ...reserved, everything, "email"];
  // The site's own settings are content, and are called `site`.
  return name !== "site" && parts.includes(name)
    ? `“${name}” is already the name of a part of the site, so use another, such as “${name}_item”`
    : null;
}

type Plain = string | number | boolean;
export type Test = {
  oneOf?: readonly Plain[];
  over?: string | number;
  under?: string | number;
  /** Both ends are included. */
  between?: readonly [string | number, string | number];
  empty?: true;
};
export type Where = Readonly<Record<string, Plain | Test>>;

export const oneOf = (...values: Plain[]): Test => ({ oneOf: values });
export const over = (value: string | number): Test => ({ over: value });
export const under = (value: string | number): Test => ({ under: value });
export const between = (from: string | number, to: string | number): Test => ({
  between: [from, to],
});
export const empty: Test = { empty: true };

export interface RoleDef {
  name: string;
  sentences: readonly Sentence[];
}
export const role = (name: string, sentences: readonly Sentence[]): RoleDef => ({
  name,
  sentences,
});

/** Someone asking, with the sentences of all their roles. */
export interface Who {
  id: string;
  sentences: readonly Sentence[];
}

/** One item, as far as it's known. Without `data`, no sentence with a `where` opens it. */
export interface Item {
  /** Who made it: a person, and the AI agent that did it for them, if one did. */
  by?: readonly string[];
  sharedWith?: readonly string[];
  data?: Readonly<Record<string, unknown>>;
}

export const listed = <T>(x: T | readonly T[]): readonly T[] => (Array.isArray(x) ? x : [x as T]);

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

/** What each kind of field can be compared with. Anything not listed can't be in a `where`. */
export const testsFor: Partial<Record<FieldDef["kind"], readonly ("is" | keyof Test)[]>> = {
  text: ["is", "oneOf", "empty"],
  slug: ["is", "oneOf", "empty"],
  url: ["is", "oneOf", "empty"],
  enum: ["is", "oneOf", "empty"],
  reference: ["is", "oneOf", "empty"],
  boolean: ["is"],
  number: ["is", "oneOf", "over", "under", "between", "empty"],
  datetime: ["over", "under", "between", "empty"],
};

const testsIn = (wanted: Plain | Test): [string, unknown][] =>
  typeof wanted === "object" && wanted !== null ? Object.entries(wanted) : [["is", wanted]];

const fieldOf = (def: TypeDef | undefined, name: string) =>
  def && Object.hasOwn(def.fields, name) ? def.fields[name] : undefined;

/** Whether data matches. Anything it doesn't understand is a no, never a yes. */
export function matches(
  where: Where | undefined,
  data: Readonly<Record<string, unknown>>,
  def: TypeDef | undefined,
): boolean {
  return Object.entries(where ?? {}).every(([name, wanted]) => {
    const field = fieldOf(def, name);
    const tests = testsIn(wanted);
    if (!field || !tests.length) return false;
    const value = data[name];
    // Dates are compared as moments, because the same one can be written in several time zones.
    const amount = (v: unknown) =>
      field.kind === "datetime" ? Date.parse(String(v)) : typeof v === "number" ? v : Number.NaN;
    return tests.every(([test, than]) => {
      if (!(testsFor[field.kind] as readonly string[] | undefined)?.includes(test)) return false;
      if (test === "empty") return than === true && isEmpty(value);
      if (field.kind === "boolean") return (value ?? false) === than;
      if (isEmpty(value)) return false;
      const values = listed(value);
      if (test === "is") return values.includes(than);
      if (test === "oneOf") return Array.isArray(than) && values.some((v) => than.includes(v));
      const at = amount(value);
      if (test === "between")
        return Array.isArray(than) && at >= amount(than[0]) && at <= amount(than[1]);
      return test === "over" ? at > amount(than) : at < amount(than);
    });
  });
}

/** Doing something to an item starts with seeing it, and seeing it includes what's live. */
const also: Partial<Record<Verb, readonly Verb[]>> = {
  see: ["write", "publish", "delete"],
  read: ["see", "write", "publish", "delete"],
};
const says = (s: Sentence, verb: Verb) =>
  listed(s.can).some((v) => v === verb || v === "manage" || also[verb]?.includes(v));
const reaches = (s: Sentence, on: string) =>
  listed(s.on).includes(on) || listed(s.on).includes(everything);

/** The sentences that could open something of this kind, whichever item it turns out to be. */
export const about = (who: Who, verb: Verb, on: string): Sentence[] =>
  who.sentences.filter((s) => says(s, verb) && reaches(s, on));

/**
 * The sentences that open this item. Single items, lists and fields all ask this one question, so
 * they can't disagree.
 */
export function opening(
  who: Who,
  verb: Verb,
  on: string,
  item: Item,
  def: TypeDef | undefined,
): Sentence[] {
  return about(who, verb, on).filter((s) => {
    if (s.whose && !item.by?.includes(who.id))
      if (s.whose === "own" || !item.sharedWith?.includes(who.id)) return false;
    if (!s.where) return true;
    const data = item.data;
    return data !== undefined && matches(s.where, data, def);
  });
}

/** Whether they can do this to the item. Without one, to every item there is. */
export const may = (who: Who, verb: Verb, on: string, item?: Item, def?: TypeDef): boolean =>
  item
    ? opening(who, verb, on, item, def).length > 0
    : about(who, verb, on).some((s) => !s.whose && !s.where);

export type Fields = "all" | readonly string[];
export const covers = (fields: Fields, name: string): boolean =>
  fields === "all" || fields.includes(name);

/** The fields these sentences open. Publishing or deleting an item doesn't reveal what's hidden in it. */
export function fieldsIn(sentences: readonly Sentence[], verb: "see" | "write"): Fields {
  const open = sentences.filter((s) =>
    listed(s.can).some((v) => v === "write" || v === "manage" || v === verb),
  );
  return open.some((s) => !s.fields) ? "all" : [...new Set(open.flatMap((s) => s.fields ?? []))];
}

const parts = ["can", "on", "whose", "where", "fields"];

/** Why a sentence can't be saved, in words that finish "it can't be saved, because", or null. */
export function problem(s: Sentence, types: Readonly<Record<string, TypeDef>>): string | null {
  const extra = Object.keys(s).find((k) => !parts.includes(k));
  if (extra) return `a role has no part called ${extra}`;
  const can = listed(s.can);
  const on = listed(s.on);
  if (!can.length || !on.length)
    return "each line needs something to do, and something to do it to";
  for (const target of on) {
    if (target === everything || (reserved as readonly string[]).includes(target))
      return `only the Owner and Manager can have ${target}`;
    const area: readonly Verb[] | undefined = Object.hasOwn(areas, target)
      ? areas[target as keyof typeof areas]
      : undefined;
    const def = Object.hasOwn(types, target) ? types[target] : undefined;
    if (!area && !def) return `there's no kind of content called ${target}`;
    const known: readonly Verb[] = area ?? contentVerbs;
    const wrong = can.find((v) => !known.includes(v));
    if (wrong) return `${target} can't be opened to “${wrong}”. Use ${known.join(", ")}`;
    if (area) {
      if (s.whose || s.where || s.fields) return `${target} can only be opened as a whole`;
      continue;
    }
    const unknown = s.fields?.find((name) => !fieldOf(def, name));
    if (unknown) return `${target} has no field called ${unknown}`;
    for (const [name, wanted] of Object.entries(s.where ?? {})) {
      const field = fieldOf(def, name);
      if (!field) return `${target} has no field called ${name}`;
      const why = testProblem(wanted, field);
      if (why) return `the condition on ${name} ${why}`;
    }
  }
  if (s.whose && !["own", "shared"].includes(s.whose))
    return `${s.whose} isn't a way to pick items`;
  if (s.fields && !s.fields.length) return "it names no fields, so it would open nothing";
  if (Object.keys(s.where ?? {}).length > 10) return "it has more than 10 conditions";
  return null;
}

export function testProblem(wanted: Plain | Test, field: FieldDef): string | null {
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
            (field.kind !== "enum" || field.values.includes(v));
  for (const [test, value] of tests) {
    if (!(testsFor[field.kind] as readonly string[] | undefined)?.includes(test))
      return "can't be compared that way";
    if (test === "empty") {
      if (value !== true) return "needs a value";
      continue;
    }
    const many = test === "oneOf" || test === "between";
    if (many !== Array.isArray(value)) return "needs a value";
    const values = listed(value);
    if (!values.length || (test === "between" && values.length !== 2)) return "needs a value";
    if (!values.every(fits)) return "needs a value that fits the field";
  }
  return null;
}
