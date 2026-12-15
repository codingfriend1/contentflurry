import type { FieldDef, TypeDef } from "@contentflurry/schema";
import { z } from "zod";
import { type Condition, conditionOps, conditionProblem, meets } from "../data/role-rules.ts";
import { fieldLabel, isEmptyField } from "./publish-rules.ts";
import { textOf } from "./search.ts";

// Rules the owner puts together: "when this, that must be so" (D-114). They're data, never code, and
// the sentence people read is made here, so a rule says what it does whoever wrote it.

/** The comparisons roles use, and a few that only make sense for what something must have. */
export type RuleCondition =
  | Condition
  | { field: string; op: "filled" }
  | { field: string; op: "shorter" | "longer"; value: number };

export interface OwnRule {
  type: string;
  /** All of these have to be so for the rule to count. None: it always counts. */
  when: RuleCondition[];
  /** All of these have to be so before it's published. */
  must: RuleCondition[];
}

export interface SavedRule extends OwnRule {
  id: string;
  on: boolean;
  /** Only suggested so far: the owner hasn't decided. */
  waiting: boolean;
  /** Who thought of it, when it wasn't someone who manages the site: `agent`, or the plugin's name. */
  from: string | null;
  /** Why it can't count any more, such as a field that's gone. */
  broken: string | null;
}

export const maxConditions = 10;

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
    "less",
    "between",
    "before",
    "after",
    "shorter",
    "longer",
  ]),
  value: z.union([one, z.array(one).max(100)]).optional(),
});

const lengths: readonly string[] = ["shorter", "longer"];

/** What a field can be compared with, in the order it's offered. */
export function ruleOps(f: FieldDef): RuleCondition["op"][] {
  if (f.kind === "boolean") return ["is"];
  if (f.kind === "json" || f.kind === "slug") return [];
  const text = f.kind === "text" || f.kind === "richText";
  return [
    "filled",
    ...(conditionOps[f.kind] ?? []).filter((op) => op !== "empty"),
    ...(text ? (["shorter", "longer"] as const) : []),
    "empty",
  ];
}

/**
 * Why a rule can't be saved or count, or null. It's checked as if anything could be in it. With
 * `blanks`, as for a suggestion, a value may be left out for the owner to fill in.
 */
export function ownRuleProblem(
  rule: OwnRule,
  types: Record<string, TypeDef>,
  allowed: readonly string[],
  blanks = false,
): string | null {
  const def = allowed.includes(rule.type) ? types[rule.type] : undefined;
  if (!def) return `the site has no content called ${rule.type}`;
  if (![rule.when, rule.must].every((list) => Array.isArray(list) && list.length <= maxConditions))
    return `it can have ${maxConditions} conditions at most`;
  if (!rule.must.length) return "choose what has to be right";
  for (const c of [...rule.when, ...rule.must]) {
    const field = Object.hasOwn(def.fields, c.field) ? def.fields[c.field] : undefined;
    if (!field) return `${rule.type} has no field called ${c.field}`;
    if (!ruleOps(field).includes(c.op))
      return `“${fieldLabel(def, c.field)}” can't be compared that way`;
    if (c.op === "filled" || c.op === "empty" || (blanks && c.value === undefined)) continue;
    if (c.op === "shorter" || c.op === "longer") {
      if (!Number.isInteger(c.value) || c.value < 1 || c.value > 1_000_000)
        return `“${fieldLabel(def, c.field)}” needs a number of letters`;
      continue;
    }
    const problem = conditionProblem(c as Condition, field);
    if (problem) return `“${fieldLabel(def, c.field)}” ${problem}`;
  }
  return null;
}

/** Only the parts a rule has, so nothing else that was sent along is kept. */
export function cleanRule(rule: OwnRule): OwnRule {
  const clean = (list: RuleCondition[]) =>
    list.map(
      (c) =>
        ({
          field: c.field,
          op: c.op,
          ...("value" in c && c.value !== undefined ? { value: c.value } : {}),
        }) as RuleCondition,
    );
  return { type: rule.type, when: clean(rule.when), must: clean(rule.must) };
}

function holds(c: RuleCondition, data: Record<string, unknown>, def: TypeDef): boolean {
  const field = def.fields[c.field];
  const value = data[c.field];
  if (!field) return false;
  if (c.op === "filled") return !isEmptyField(field, value);
  if (c.op === "empty") return isEmptyField(field, value);
  if (c.op === "shorter" || c.op === "longer") {
    const letters = [...textOf(value).trim()].length;
    return c.op === "shorter" ? letters < c.value : letters > c.value;
  }
  return meets([c as Condition], data, def);
}

/** The names of chosen items, such as a category. One that can't be named is said not to be live. */
export type NameOf = (type: string, id: string) => string | undefined;

const list = (words: string[], last: string) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;

const opWords: Record<RuleCondition["op"], string> = {
  is: "",
  oneOf: "",
  filled: "filled in",
  empty: "empty",
  more: "more than",
  less: "less than",
  before: "before",
  after: "after",
  between: "between",
  shorter: "shorter than",
  longer: "longer than",
};

/** "“Rating” is between 1 and 5", or "must be" for what's asked. */
function say(c: RuleCondition, def: TypeDef, nameOf: NameOf, be: "is" | "must be"): string {
  const field = def.fields[c.field];
  const start = `“${fieldLabel(def, c.field)}” ${be}${opWords[c.op] ? ` ${opWords[c.op]}` : ""}`;
  if (c.op === "filled" || c.op === "empty") return start;
  if (c.value === undefined) return `${start} …`;
  const one = (v: unknown) => {
    // Still being chosen.
    if (v === "" || Number.isNaN(v)) return "…";
    if (typeof v === "boolean") return v ? "yes" : "no";
    if (field?.kind === "reference")
      return nameOf(field.to, String(v)) ?? "something that isn't live";
    if (field?.kind === "datetime") return `${String(v).slice(0, 16).replace("T", " ")} UTC`;
    if (typeof v === "number") return String(v);
    // A value can come from a plugin, so it's kept too short to pass for a message of ours.
    const text = String(v).replace(/\s+/g, " ");
    return `“${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`;
  };
  const values = [c.value].flat().map(one);
  if (!values.length) values.push("…");
  if (lengths.includes(c.op)) return `${start} ${values[0]} letters`;
  return `${start} ${list(values, c.op === "between" ? "and" : "or")}`;
}

const allOf = (conditions: RuleCondition[], def: TypeDef, nameOf: NameOf, be: "is" | "must be") =>
  list(
    conditions.map((c) => say(c, def, nameOf, be)),
    "and",
  );

/** The whole rule in words: "When “Categories” is Reviews, “Rating” must be between 1 and 5." */
export function ruleSentence(rule: OwnRule, def: TypeDef, nameOf: NameOf): string {
  const must = rule.must.length ? allOf(rule.must, def, nameOf, "must be") : "…";
  const said = rule.when.length ? `When ${allOf(rule.when, def, nameOf, "is")}, ${must}` : must;
  return said.endsWith("…") ? said : `${said}.`;
}

/** What to put right for this rule, or nothing when it's met or doesn't count here. */
export function ownRuleFixes(
  rule: OwnRule,
  data: Record<string, unknown>,
  def: TypeDef,
  nameOf: NameOf,
): string[] {
  if (!rule.when.every((c) => holds(c, data, def))) return [];
  const why = rule.when.length ? `, because ${allOf(rule.when, def, nameOf, "is")}` : "";
  return rule.must
    .filter((c) => !holds(c, data, def))
    .map((c) => `${say(c, def, nameOf, "must be")}${why}.`);
}
