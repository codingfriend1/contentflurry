import { type ContentType, type FieldDef, linksTo } from "@contentflurry/schema";
import { z } from "zod";
import { testProblem } from "../access/permission-format.ts";
import { type Conditions, type If, matches } from "../access/role.ts";
import { textOf } from "../content/search.ts";
import { fieldLabel, isEmptyField } from "./fields.ts";
import { checksFor, type ReadyCheck, readyChecks } from "./ready.ts";

// What has to be right before something is published: "when this, that must be so" (D-155).
// A rule is data, never code, and the sentence people read is made here, so it says what it does
// whoever wrote it.

/** A comparison a role can make too, in the words of a form: its `where` says the same as an object. */
export type Condition =
  | { field: string; op: "filled" | "empty" }
  | {
      field: string;
      op: "is" | "more" | "from" | "less" | "upTo" | "before" | "after";
      value: string | number | boolean;
    }
  | { field: string; op: "oneOf"; value: (string | number)[] }
  /** Both ends are included. */
  | { field: string; op: "between"; value: [string | number, string | number] };

/** What each kind of field can be compared with, in the order it's offered. */
export const conditionOps: Partial<Record<FieldDef["kind"], readonly Condition["op"][]>> = {
  text: ["is", "oneOf", "filled", "empty"],
  slug: ["is", "oneOf", "filled", "empty"],
  url: ["is", "oneOf", "filled", "empty"],
  choice: ["is", "oneOf", "filled", "empty"],
  reference: ["is", "oneOf", "filled", "empty"],
  boolean: ["is"],
  number: ["is", "more", "from", "less", "upTo", "between", "filled", "empty"],
  datetime: ["before", "upTo", "after", "from", "between", "filled", "empty"],
};

const tests = {
  oneOf: "$in",
  more: "$gt",
  after: "$gt",
  from: "$gte",
  less: "$lt",
  before: "$lt",
  upTo: "$lte",
} as const;
const testOf = (c: Condition): Conditions[string] => {
  if (!("value" in c)) return { $exists: c.op === "filled" };
  if (c.op === "is") return c.value;
  if (c.op === "between") return { $gte: c.value[0], $lte: c.value[1] };
  return { [tests[c.op]]: c.value };
};

/** Conditions as a role keeps them. Two on one field both have to be so. */
export function ifOf(conditions: readonly Condition[]): If {
  const all: Record<string, Conditions[string]> = {};
  for (const c of conditions) {
    const before = all[c.field];
    const test = testOf(c);
    all[c.field] =
      typeof before === "object" && typeof test === "object" ? { ...before, ...test } : test;
  }
  return conditions.length ? all : true;
}

/** And back, for a form or a sentence. */
export const conditionsOf = (wanted: If, def: ContentType | undefined): Condition[] =>
  Object.entries(wanted === true ? {} : wanted).flatMap(([field, wanted]) => {
    if (typeof wanted !== "object") return [{ field, op: "is" as const, value: wanted }];
    const dates = def?.fields[field]?.kind === "datetime";
    const { $gte, $lte, ...rest } = wanted;
    const both = $gte !== undefined && $lte !== undefined;
    const op = {
      $in: "oneOf",
      $gt: dates ? "after" : "more",
      $gte: "from",
      $lt: dates ? "before" : "less",
      $lte: "upTo",
    };
    return [
      ...(both ? [{ field, op: "between", value: [$gte, $lte] } as Condition] : []),
      ...Object.entries(both ? rest : wanted).map(
        ([test, value]) =>
          (test === "$exists"
            ? { field, op: value ? "filled" : "empty" }
            : { field, op: op[test as keyof typeof op], value }) as Condition,
      ),
    ];
  });

/**
 * `field` is one of the item's own, or one of an item it points to: `author.bio`. Only one step, and
 * only where there's one item to look at. The comparisons are the ones roles use, and more.
 */
export type RuleCondition =
  | Condition
  | { field: string; op: "shorter" | "longer" | "atLeast" | "atMost"; value: number }
  | { field: string; op: "contains" | "lacks" | "starts" | "ends" | "looks"; value: string }
  /** Compared with another field of the same item. */
  | { field: string; op: "is" | "more" | "less" | "before" | "after"; than: string };

/** What has to be so: a comparison, or one of the ready-made checks. */
export type Need = RuleCondition | { check: ReadyCheck };

export interface Rule {
  type: string;
  /** All of these have to be so for the rule to count. None: it always counts. */
  when: RuleCondition[];
  /** All of these have to be so before it's published. */
  must: Need[];
  /** One of `must` is enough. */
  any?: boolean;
}

/** `warn` says so before publishing, and a person can go on. Nobody can publish past `stop`. */
export const ruleLevels = ["off", "warn", "stop"] as const;
export type RuleLevel = (typeof ruleLevels)[number];

export interface SavedRule extends Rule {
  id: string;
  /** `waiting`: only suggested so far, and nobody has decided. */
  level: RuleLevel | "waiting";
  /** One every site starts with, for this ready-made check. It can be set, but not changed. */
  ready: boolean;
  /** Who thought of it, when it wasn't someone who manages the site: `agent`, or the plugin's name. */
  from: string | null;
  /** Why it can't count any more, such as a field that's gone. */
  broken: string | null;
}

/** Something a rule asks for that isn't right yet. */
export interface Unmet {
  level: "warn" | "stop";
  fix: string;
  /** The ready-made check that found it, or the item's own field that's wrong. */
  check?: ReadyCheck;
  field?: string;
}

const maxConditions = 10;

const one = z.union([z.string().max(500), z.number(), z.boolean()]);
/** The shape of a condition from a plugin or an agent. Whether it fits the field is checked later. */
export const ruleConditionSchema = z.strictObject({
  field: z.string().max(100),
  op: z.enum([
    "filled",
    "empty",
    "is",
    "oneOf",
    "more",
    "from",
    "less",
    "upTo",
    "between",
    "before",
    "after",
    "shorter",
    "longer",
    "atLeast",
    "atMost",
    "contains",
    "lacks",
    "starts",
    "ends",
    "looks",
  ]),
  value: z.union([one, z.array(one).max(100)]).optional(),
  than: z.string().max(100).optional(),
});
export const needSchema = z.union([
  ruleConditionSchema,
  z.strictObject({ check: z.enum(readyChecks) }),
]);

const numbers: readonly string[] = ["shorter", "longer", "atLeast", "atMost"];
const texts: readonly string[] = ["contains", "lacks", "starts", "ends", "looks"];
/** What a field can be compared with another field by, for each kind that can. */
const thanOps: Partial<Record<FieldDef["kind"], readonly RuleCondition["op"][]>> = {
  number: ["is", "more", "less"],
  datetime: ["before", "after"],
};

/** What a field can be compared with, in the order it's offered. */
export function ruleOps(f: FieldDef): RuleCondition["op"][] {
  if (f.kind === "boolean") return ["is"];
  if (f.kind === "json" || f.kind === "slug") return [];
  const written = f.kind === "text" || f.kind === "richText";
  const short = f.kind === "text" || f.kind === "url";
  return [
    "filled",
    ...(conditionOps[f.kind] ?? []).filter((op) => op !== "filled" && op !== "empty"),
    ...(written || short ? (["contains", "lacks"] as const) : []),
    ...(short ? (["starts", "ends", "looks"] as const) : []),
    ...(written ? (["shorter", "longer"] as const) : []),
    ...("many" in f && f.many ? (["atLeast", "atMost"] as const) : []),
    "empty",
  ];
}

/** The fields one can be compared with: others of the same kind on the same item. */
export function ruleThan(def: ContentType, name: string): string[] {
  const field = def.fields[name];
  if (!field || !thanOps[field.kind]) return [];
  return Object.keys(def.fields).filter((n) => n !== name && def.fields[n]?.kind === field.kind);
}

type Types = Record<string, ContentType>;
interface Found {
  field: FieldDef;
  /** The field in quotes, and whose it is. */
  label: string;
  /** For `author.bio`: the field that points there, and to what. */
  via?: { field: string; type: string };
  name: string;
}

function find(types: Types, type: string, path: string): Found | null {
  const own = (t: string, name: string) => {
    const def = types[t];
    const field = def && Object.hasOwn(def.fields, name) ? def.fields[name] : undefined;
    return def && field ? { field, label: `“${fieldLabel(def, name)}”`, name } : null;
  };
  const [first = "", second, ...more] = path.split(".");
  const start = own(type, first);
  if (!start || second === undefined) return start;
  const { field } = start;
  // Rules look through a link to one type only.
  if (more.length || field.kind !== "reference" || field.many || typeof field.to !== "string")
    return null;
  const end = own(field.to, second);
  return (
    end && { ...end, label: `${start.label}'s ${end.label}`, via: { field: first, type: field.to } }
  );
}

/** Every field a rule about `type` can use, those of the items it points to included. */
export function ruleFields(
  types: Types,
  type: string,
  allowed: readonly string[],
): { path: string; field: FieldDef; to?: string }[] {
  const usable = (t: string) =>
    Object.entries(types[t]?.fields ?? {}).filter(([, f]) => ruleOps(f).length);
  return [
    ...usable(type).map(([path, field]) => ({ path, field })),
    ...usable(type).flatMap(([via, f]) => {
      const to = f.kind === "reference" && !f.many && typeof f.to === "string" ? f.to : "";
      return to && allowed.includes(to)
        ? usable(to).map(([name, field]) => ({ path: `${via}.${name}`, field, to }))
        : [];
    }),
  ];
}

/**
 * Why a rule can't be saved or count, or null. It's checked as if anything could be in it. With
 * `blanks`, as for a suggestion, a value may be left out for the owner to fill in.
 */
export function ruleProblem(
  rule: Rule,
  types: Types,
  allowed: readonly string[],
  blanks = false,
): string | null {
  const def = allowed.includes(rule.type) ? types[rule.type] : undefined;
  if (!def) return `the site has no content called ${rule.type}`;
  if (![rule.when, rule.must].every((list) => Array.isArray(list) && list.length <= maxConditions))
    return `it can have ${maxConditions} conditions at most`;
  if (!rule.must.length) return "choose what has to be right";
  for (const c of [...rule.when, ...rule.must]) {
    if ("check" in c) {
      if (!checksFor(def).includes(c.check))
        return `${rule.type} has nothing to check for ${c.check}`;
      continue;
    }
    const found = find(types, rule.type, c.field);
    if (!found || (found.via && !allowed.includes(found.via.type)))
      return `${rule.type} has no field called ${c.field}`;
    const { field, label } = found;
    if (!ruleOps(field).includes(c.op)) return `${label} can't be compared that way`;
    if ("than" in c && c.than !== undefined) {
      if (
        found.via ||
        !ruleThan(def, c.field).includes(c.than) ||
        !thanOps[field.kind]?.includes(c.op)
      )
        return `${label} can't be compared with ${c.than}`;
      continue;
    }
    if (c.op === "filled" || c.op === "empty") continue;
    const value = "value" in c ? c.value : undefined;
    if (value === undefined) {
      if (blanks) continue;
      return `${label} needs a value`;
    }
    if (numbers.includes(c.op)) {
      if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 1_000_000)
        return `${label} needs a whole number`;
    } else if (texts.includes(c.op)) {
      if (typeof value !== "string" || !value.trim() || value.length > 200)
        return `${label} needs a text of 200 letters at most`;
    } else {
      const problem = testProblem(testOf(c as Condition), field);
      if (problem) return `${label} ${problem}`;
    }
  }
  return null;
}

/** Only the parts a rule has, so nothing else that was sent along is kept. */
export function cleanRule(rule: Rule): Rule {
  const clean = (c: RuleCondition) =>
    ({
      field: c.field,
      op: c.op,
      ...("than" in c && c.than !== undefined
        ? { than: c.than }
        : "value" in c && c.value !== undefined
          ? { value: c.value }
          : {}),
    }) as RuleCondition;
  return {
    type: rule.type,
    when: rule.when.map(clean),
    must: rule.must.map((n) => ("check" in n ? { check: n.check } : clean(n))),
    ...(rule.any && rule.must.length > 1 ? { any: true } : {}),
  };
}

/** Case and the way an accent is typed don't matter. */
const plain = (text: string) => text.normalize("NFC").toLowerCase().trim();

/**
 * Whether a text looks like a pattern: `#` is a digit, `@` a letter and `*` anything. The rest is
 * itself. It only ever goes back to the last `*`, so no pattern can make it slow the way a regular
 * expression can.
 */
export function looksLike(pattern: string, text: string): boolean {
  const p = [...plain(pattern)];
  const t = [...plain(text)];
  const fits = (want: string | undefined, letter: string) =>
    want === "#" ? /\d/.test(letter) : want === "@" ? /\p{L}/u.test(letter) : want === letter;
  let i = 0;
  let star = -1;
  let from = 0;
  let j = 0;
  while (j < t.length) {
    if (p[i] === "*") {
      star = i++;
      from = j;
    } else if (i < p.length && fits(p[i], t[j] as string)) {
      i++;
      j++;
    } else if (star >= 0) {
      i = star + 1;
      j = ++from;
    } else return false;
  }
  return p.slice(i).every((x) => x === "*");
}

/** What a rule needs to know about the rest of the site. */
interface RuleWorld {
  types: Types;
  /** The names of chosen items, such as a category. One that can't be named is said not to be live. */
  nameOf: NameOf;
  /** What's live of an item another one points to. */
  live: (type: string, id: string) => Record<string, unknown> | undefined;
  /** What the ready-made checks found in the item. Only asked when a rule needs one. */
  found: () => readonly { check: ReadyCheck; fix: string }[];
}
export type NameOf = (type: string, id: string) => string | undefined;

function holds(c: Need, rule: Rule, item: Record<string, unknown>, world: RuleWorld): boolean {
  if ("check" in c) return !world.found().some((f) => f.check === c.check);
  const found = find(world.types, rule.type, c.field);
  if (!found) return false;
  const { field, via, name } = found;
  const data = via ? (world.live(via.type, String(item[via.field] ?? "")) ?? {}) : item;
  const value = data[name];
  if (c.op === "filled") return !isEmptyField(field, value);
  if (c.op === "empty") return isEmptyField(field, value);
  const def = world.types[via?.type ?? rule.type];
  if ("than" in c && c.than !== undefined) {
    const other = data[c.than];
    if (isEmptyField(field, value) || isEmptyField(field, other)) return false;
    return matches(
      { [name]: testOf({ field: name, op: c.op, value: other } as Condition) },
      data,
      def,
    );
  }
  const want = "value" in c ? c.value : undefined;
  const text = () => plain(textOf(value));
  switch (c.op) {
    case "shorter":
      return [...textOf(value).trim()].length < Number(want);
    case "longer":
      return [...textOf(value).trim()].length > Number(want);
    case "atLeast":
      return [value ?? []].flat().length >= Number(want);
    case "atMost":
      return [value ?? []].flat().length <= Number(want);
    case "contains":
      return text().includes(plain(String(want)));
    case "lacks":
      return !text().includes(plain(String(want)));
    case "starts":
      return text().startsWith(plain(String(want)));
    case "ends":
      return text().endsWith(plain(String(want)));
    case "looks":
      return looksLike(String(want), textOf(value));
    default:
      return matches({ [name]: testOf(c as Condition) }, data, def);
  }
}

const list = (words: string[], last: string) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;

/** How a comparison reads as what's so, and as what's asked. */
const opWords: Record<RuleCondition["op"], readonly [is: string, must: string]> = {
  is: ["is", "must be"],
  oneOf: ["is", "must be"],
  filled: ["is filled in", "must be filled in"],
  empty: ["is empty", "must be empty"],
  more: ["is more than", "must be more than"],
  from: ["is at least", "must be at least"],
  less: ["is less than", "must be less than"],
  upTo: ["is at most", "must be at most"],
  before: ["is before", "must be before"],
  after: ["is after", "must be after"],
  between: ["is between", "must be between"],
  shorter: ["is shorter than", "must be shorter than"],
  longer: ["is longer than", "must be longer than"],
  atLeast: ["has at least", "must have at least"],
  atMost: ["has at most", "must have at most"],
  contains: ["contains", "must contain"],
  lacks: ["doesn't contain", "must not contain"],
  starts: ["starts with", "must start with"],
  ends: ["ends with", "must end with"],
  looks: ["looks like", "must look like"],
};

const dayWords: Partial<typeof opWords> = {
  from: ["is on or after", "must be on or after"],
  upTo: ["is on or before", "must be on or before"],
};

const checkWords: Record<ReadyCheck, string> = {
  pictures: "every picture must have a description",
  links: "links and buttons must lead somewhere",
  headings: "headings must not skip a level",
  title: "the title must not be too long for search results",
  summary: "there must be a summary",
};

type Words = Pick<RuleWorld, "types" | "nameOf">;

/** "“Rating” is between 1 and 5", or "must be" for what's asked. */
function say(c: Need, type: string, { types, nameOf }: Words, as: "is" | "must"): string {
  if ("check" in c) return checkWords[c.check];
  const found = find(types, type, c.field);
  const words = (found?.field.kind === "datetime" && dayWords[c.op]) || opWords[c.op];
  const start = `${found?.label ?? `“${c.field}”`} ${words[as === "is" ? 0 : 1]}`;
  if (c.op === "filled" || c.op === "empty") return start;
  if ("than" in c && c.than !== undefined)
    return `${start} ${find(types, type, c.than)?.label ?? `“${c.than}”`}`;
  const value = "value" in c ? c.value : undefined;
  if (value === undefined) return `${start} …`;
  const field = found?.field;
  const one = (v: unknown) => {
    // Still being chosen.
    if (v === "" || Number.isNaN(v)) return "…";
    if (typeof v === "boolean") return v ? "yes" : "no";
    if (typeof v === "number") return String(v);
    if (field?.kind === "reference")
      return (
        linksTo(field)
          .map((to) => nameOf(to, String(v)))
          .find(Boolean) ?? "something that isn't live"
      );
    if (field?.kind === "datetime") return `${String(v).slice(0, 16).replace("T", " ")} UTC`;
    // A value can come from a plugin, so it's kept too short to pass for a message of ours.
    const words = field?.kind === "choice" ? (field.choices[String(v)] ?? v) : v;
    const text = String(words).replace(/\s+/g, " ");
    return `“${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`;
  };
  const values = ([value].flat() as unknown[]).map(one);
  if (!values.length) values.push("…");
  if (c.op === "shorter" || c.op === "longer") return `${start} ${values[0]} letters`;
  return `${start} ${list(values, c.op === "between" ? "and" : "or")}`;
}

const sayAll = (conditions: Need[], type: string, words: Words, as: "is" | "must", join = "and") =>
  list(
    conditions.map((c) => say(c, type, words, as)),
    join,
  );

const sentence = (words: string) => words.replace(/^\p{Ll}/u, (first) => first.toUpperCase());

/** The whole rule in words: "When “Categories” is Reviews, “Rating” must be between 1 and 5." */
export function ruleSentence(rule: Rule, words: Words): string {
  const must = rule.must.length
    ? sayAll(rule.must, rule.type, words, "must", rule.any ? "or" : "and")
    : "…";
  const said = rule.when.length
    ? `When ${sayAll(rule.when, rule.type, words, "is")}, ${must}`
    : sentence(must);
  return said.endsWith("…") ? said : `${said}.`;
}

/** What to put right for this rule, or nothing when it's met or doesn't count here. */
export function ruleFixes(
  rule: Rule,
  data: Record<string, unknown>,
  world: RuleWorld,
): Omit<Unmet, "level">[] {
  const so = (c: Need) => holds(c, rule, data, world);
  if (!rule.when.every(so)) return [];
  const why = rule.when.length ? `, because ${sayAll(rule.when, rule.type, world, "is")}` : "";
  if (rule.any)
    return rule.must.some(so)
      ? []
      : [{ fix: sentence(`${sayAll(rule.must, rule.type, world, "must", "or")}${why}.`) }];
  return rule.must
    .filter((c) => !so(c))
    .flatMap((c): Omit<Unmet, "level">[] =>
      "check" in c
        ? world.found().filter((f) => f.check === c.check)
        : [{ field: c.field, fix: `${say(c, rule.type, world, "must")}${why}.` }],
    );
}
