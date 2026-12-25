import type { Plain, Test } from "@contentflurry/query/compare";
import { type Conditions, type Field, type If, listed, testsFor } from "./role.ts";

/** A comparison in the words of a form. Its `if` says the same as an object. */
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

/** What each kind of field can be compared with, in the order a form offers it. */
export const conditionOps: Readonly<Record<string, readonly Condition["op"][]>> = {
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

/** One condition as an `if` keeps it. */
export const testOf = (c: Condition): Conditions[string] => {
  if (!("value" in c)) return { $exists: c.op === "filled" };
  if (c.op === "is") return c.value;
  if (c.op === "between") return { $gte: c.value[0], $lte: c.value[1] };
  return { [tests[c.op]]: c.value };
};

/** Conditions as an `if`. Two on one field both have to be so. */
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
export const conditionsOf = (
  wanted: If,
  def: { fields: Readonly<Record<string, Field>> } | undefined,
): Condition[] =>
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

const testsIn = (wanted: Plain | Test): [string, unknown][] =>
  typeof wanted === "object" && wanted !== null ? Object.entries(wanted) : [["is", wanted]];

/** Why a comparison doesn't fit a field, in words that follow its name, or null. */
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
