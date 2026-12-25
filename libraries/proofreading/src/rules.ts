import {
  type Condition,
  conditionOps,
  matches,
  testOf,
  testProblem,
} from "@contentflurry/authorization";
import { type FieldDef, linksTo } from "@contentflurry/collections/schema";
import { z } from "zod";
import { fieldLabel, isEmptyField, type Kind, type Kinds } from "./fields.ts";
import { looksLike, plain } from "./looks.ts";

// What has to be right before something is published: "when this, that must be so". A rule is data,
// never code, and the sentence people read is made here, so it says what it does whoever wrote it.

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
export type Need<C extends string = string> = RuleCondition | { check: C };

export interface Rule<C extends string = string> {
  type: string;
  /** All of these have to be so for the rule to count. None: it always counts. */
  when: RuleCondition[];
  /** All of these have to be so before it's published. */
  must: Need<C>[];
  /** One of `must` is enough. */
  any?: boolean;
}

/** What a rule's problem is checked against: the kinds, which of them rules may be about, and the ready-made checks each one has. */
export interface RuleSite {
  types: Kinds;
  allowed: readonly string[];
  checksOf: (type: string) => readonly string[];
}

/** `warn` says so before publishing, and a person can go on. Nobody can publish past `stop`. */
export const ruleLevels = ["off", "warn", "stop"] as const;
export type RuleLevel = (typeof ruleLevels)[number];

export interface SavedRule<C extends string = string> extends Rule<C> {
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
export interface Unmet<C extends string = string> {
  level: "warn" | "stop";
  fix: string;
  /** The ready-made check that found it, or the item's own field that's wrong. */
  check?: C;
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
/** The shape of what a rule needs, with the names of the ready-made checks there are. */
export const needSchemaOf = <C extends string>(checks: readonly [C, ...C[]]) =>
  z.union([ruleConditionSchema, z.strictObject({ check: z.enum(checks) })]);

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
export function ruleThan(def: Kind, name: string): string[] {
  const field = def.fields[name];
  if (!field || !thanOps[field.kind]) return [];
  return Object.keys(def.fields).filter((n) => n !== name && def.fields[n]?.kind === field.kind);
}

interface Found {
  field: FieldDef;
  /** The field in quotes, and whose it is. */
  label: string;
  /** For `author.bio`: the field that points there, and to what. */
  via?: { field: string; type: string };
  name: string;
}

function find(types: Kinds, type: string, path: string): Found | null {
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
  types: Kinds,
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

/** Only the parts a rule has, so nothing else that was sent along is kept. */
export function cleanRule<C extends string>(rule: Rule<C>): Rule<C> {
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

/**
 * Why a rule can't be saved or count, or null. It's checked as if anything could be in it. With
 * `blanks`, as for a suggestion, a value may be left out for the owner to fill in.
 */
export function ruleProblem(
  rule: Rule,
  { types, allowed, checksOf }: RuleSite,
  blanks = false,
): string | null {
  const def = allowed.includes(rule.type) ? types[rule.type] : undefined;
  if (!def) return `the site has no content called ${rule.type}`;
  if (![rule.when, rule.must].every((list) => Array.isArray(list) && list.length <= maxConditions))
    return `it can have ${maxConditions} conditions at most`;
  if (!rule.must.length) return "choose what has to be right";
  for (const c of [...rule.when, ...rule.must]) {
    if ("check" in c) {
      if (!checksOf(rule.type).includes(c.check))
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

/** What a rule needs to know about the rest of the site to say it in words. */
export interface RuleWords {
  types: Kinds;
  /** The names of chosen items, such as a category. One that can't be named is said not to be live. */
  nameOf: NameOf;
  /** A ready-made check as what has to be so, such as "every picture must have a description". */
  says: (check: string) => string;
}

/** And to say whether an item meets it. */
export interface RuleWorld extends RuleWords {
  /** The words of a value, such as rich text, to compare and measure. */
  textOf: (value: unknown) => string;
  /** What's live of an item another one points to. */
  live: (type: string, id: string) => Record<string, unknown> | undefined;
  /** What the ready-made checks found in the item. Only asked when a rule needs one. */
  found: () => readonly { check: string; fix: string }[];
}
export type NameOf = (type: string, id: string) => string | undefined;

function holds(c: Need, rule: Rule, item: Record<string, unknown>, world: RuleWorld): boolean {
  if ("check" in c) return !world.found().some((f) => f.check === c.check);
  const found = find(world.types, rule.type, c.field);
  if (!found) return false;
  const { field, via, name } = found;
  const data = via ? (world.live(via.type, String(item[via.field] ?? "")) ?? {}) : item;
  const value = data[name];
  const { textOf } = world;
  if (c.op === "filled") return !isEmptyField(field, value, textOf);
  if (c.op === "empty") return isEmptyField(field, value, textOf);
  const def = world.types[via?.type ?? rule.type];
  if ("than" in c && c.than !== undefined) {
    const other = data[c.than];
    if (isEmptyField(field, value, textOf) || isEmptyField(field, other, textOf)) return false;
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

/** "“Rating” is between 1 and 5", or "must be" for what's asked. */
function say(c: Need, type: string, { types, nameOf, says }: RuleWords, as: "is" | "must"): string {
  if ("check" in c) return says(c.check);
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

const sayAll = (
  conditions: Need[],
  type: string,
  words: RuleWords,
  as: "is" | "must",
  join = "and",
) =>
  list(
    conditions.map((c) => say(c, type, words, as)),
    join,
  );

const sentence = (words: string) => words.replace(/^\p{Ll}/u, (first) => first.toUpperCase());

/** The whole rule in words: "When “Categories” is Reviews, “Rating” must be between 1 and 5." */
export function ruleSentence(rule: Rule, words: RuleWords): string {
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
