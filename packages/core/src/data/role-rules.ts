import type { FieldDef, TypeDef } from "@contentflurry/schema";

/**
 * One "Some" sentence in a custom role: which items of a type, which of their fields, and what can
 * be done with them. Rules only add to each other and to the role's plain permissions, so a role
 * never has to be read as "this, except that". A field that isn't named stays hidden.
 */
export interface RoleRule {
  type: string;
  /** Every item, the person's own and those shared with them, or only their own. */
  reach: "all" | "shared" | "own";
  /** All of these must be true of the item, both before and after a change. */
  where: Condition[];
  /** Fields that can be seen. The title and address always can, to tell items apart. */
  read: "all" | string[];
  /** Fields that can be changed, and so also seen. */
  edit: "all" | string[];
  publish: boolean;
  delete: boolean;
}

export type Condition =
  | { field: string; op: "empty" }
  | {
      field: string;
      op: "is" | "more" | "less" | "before" | "after";
      value: string | number | boolean;
    }
  | { field: string; op: "oneOf"; value: (string | number)[] }
  /** Both ends are included. */
  | { field: string; op: "between"; value: [string | number, string | number] };

/** What each kind of field can be compared with. Anything not listed can't be a condition. */
export const conditionOps: Partial<Record<FieldDef["kind"], readonly Condition["op"][]>> = {
  text: ["is", "oneOf", "empty"],
  slug: ["is", "oneOf", "empty"],
  url: ["is", "oneOf", "empty"],
  enum: ["is", "oneOf", "empty"],
  reference: ["is", "oneOf", "empty"],
  boolean: ["is"],
  number: ["is", "more", "less", "between", "empty"],
  datetime: ["before", "after", "between", "empty"],
};

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

/** Whether data meets every condition. Anything it doesn't understand is a no, never a yes. */
export function meets(
  where: readonly Condition[],
  data: Record<string, unknown>,
  def: TypeDef | undefined,
): boolean {
  return where.every((c) => {
    const field = def && Object.hasOwn(def.fields, c.field) ? def.fields[c.field] : undefined;
    if (!field || !conditionOps[field.kind]?.includes(c.op)) return false;
    const value = data[c.field];
    if (c.op === "empty") return isEmpty(value);
    if (field.kind === "boolean") return c.op === "is" && (value ?? false) === c.value;
    if (isEmpty(value)) return false;
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (c.op === "is") return values.includes(c.value);
    if (c.op === "oneOf")
      return Array.isArray(c.value) && values.some((v) => (c.value as unknown[]).includes(v));
    // Dates are compared as moments, because the same one can be written in several time zones.
    const amount = (v: unknown) =>
      field.kind === "datetime" ? Date.parse(String(v)) : typeof v === "number" ? v : Number.NaN;
    const at = amount(value);
    if (c.op === "between")
      return Array.isArray(c.value) && at >= amount(c.value[0]) && at <= amount(c.value[1]);
    const than = amount(c.value);
    return c.op === "more" || c.op === "after" ? at > than : at < than;
  });
}

export const covers = (fields: "all" | readonly string[], name: string): boolean =>
  fields === "all" || fields.includes(name);

/** Whether a rule allows this kind of action on the items it covers. */
export function ruleAllows(rule: RoleRule, verb: string): boolean {
  if (verb === "readDrafts") return true;
  if (verb === "write") return rule.edit === "all" || rule.edit.length > 0;
  return (verb === "publish" && rule.publish) || (verb === "delete" && rule.delete);
}

/** Why a condition's value doesn't fit its field, or null. */
export function conditionProblem(c: Condition, field: FieldDef): string | null {
  if (c.op === "empty") return null;
  const list: unknown[] =
    c.op === "oneOf" || c.op === "between" ? (Array.isArray(c.value) ? c.value : []) : [c.value];
  if (!list.length || (c.op === "between" && list.length !== 2)) return "needs a value";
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
  return list.every(fits) ? null : "needs a value that fits the field";
}

const ruleKeys = ["delete", "edit", "publish", "reach", "read", "type", "where"];

/** Why a rule can't be saved, or null. */
export function ruleProblem(
  rule: RoleRule,
  types: Record<string, TypeDef>,
  allowed: readonly string[],
): string | null {
  const def = allowed.includes(rule.type) ? types[rule.type] : undefined;
  if (!def) return `${rule.type} isn't a kind of content a role can hold`;
  if (Object.keys(rule).some((k) => !ruleKeys.includes(k)))
    return "it has a part this version doesn't know";
  if (!["all", "shared", "own"].includes(rule.reach))
    return `${rule.reach} isn't a way to pick items`;
  if (typeof rule.publish !== "boolean" || typeof rule.delete !== "boolean")
    return "publish and delete must be yes or no";
  for (const list of [rule.read, rule.edit]) {
    if (list === "all") continue;
    if (!Array.isArray(list)) return "its fields must be a list";
    const unknown = list.find((name) => !Object.hasOwn(def.fields, name));
    if (unknown !== undefined) return `${rule.type} has no field called ${unknown}`;
  }
  if (!Array.isArray(rule.where) || rule.where.length > 10) return "it has too many conditions";
  for (const c of rule.where) {
    const field = Object.hasOwn(def.fields, c.field) ? def.fields[c.field] : undefined;
    if (!field) return `${rule.type} has no field called ${c.field}`;
    if (!conditionOps[field.kind]?.includes(c.op)) return `${c.field} can't be compared that way`;
    const problem = conditionProblem(c, field);
    if (problem) return `the condition on ${c.field} ${problem}`;
  }
  return null;
}

/** Saved rules, leaving out any with a part this version doesn't know: less access, never more. */
export function readRules(json: string): RoleRule[] {
  const list = JSON.parse(json) as unknown;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (r): r is RoleRule =>
      Boolean(r) && typeof r === "object" && Object.keys(r).sort().join() === ruleKeys.join(),
  );
}
