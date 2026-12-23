/*
 * One comparison on one field, as SQL. It reads a query the way a permission's `if` reads a record:
 * a field that's missing, empty or an empty list has no value, a yes-or-no field that's missing is
 * no, and dates are compared as moments, whatever time zone they were written in. So a list finds
 * exactly the records a permission with the same words would open.
 */

export type Plain = string | number | boolean;
/** The ways to compare, in MongoDB's words, and `is` for a plain value. */
export type Comparison = "is" | "$in" | "$ne" | "$gt" | "$gte" | "$lt" | "$lte" | "$exists";
/** A field, as far as comparing it needs to know. */
export interface Field {
  kind: string;
  /** A list of values, such as several choices. */
  many?: boolean | undefined;
}
export interface Sql {
  sql: string;
  values: (string | number)[];
}

const signs = { $gt: ">", $gte: ">=", $lt: "<", $lte: "<=" } as const;
const stored = (v: Plain) => (typeof v === "boolean" ? Number(v) : v);

/**
 * `column` is SQL the caller wrote, such as `json_extract(v.data, '$.size')`: never something a
 * visitor typed. The value always goes in as a parameter.
 */
export function fieldTest(column: string, field: Field, test: Comparison, than: unknown): Sql {
  const filled = `coalesce(${column}, '') NOT IN ('', '[]')`;
  const list = (v: unknown) => JSON.stringify([v].flat().map((x) => stored(x as Plain)));
  if (test === "$exists") return { sql: than ? filled : `NOT (${filled})`, values: [] };
  if (field.kind === "boolean") {
    const is = `coalesce(${column}, 0)`;
    if (test === "$in")
      return { sql: `${is} IN (SELECT value FROM json_each(?))`, values: [list(than)] };
    if (test === "is" || test === "$ne")
      return { sql: `${is} ${test === "is" ? "=" : "<>"} ?`, values: [stored(than as Plain)] };
    throw new RangeError(`A yes-or-no field can't be compared with ${test}.`);
  }
  if (field.many) {
    if (test === "is" || test === "$in" || test === "$ne") {
      const some = `EXISTS (SELECT 1 FROM json_each(nullif(${column}, '')) c WHERE c.value IN (SELECT value FROM json_each(?)))`;
      return { sql: test === "$ne" ? `NOT ${some}` : some, values: [list(than)] };
    }
    throw new RangeError(`A list can't be compared with ${test}.`);
  }
  if (test === "is") return { sql: `${column} = ?`, values: [stored(than as Plain)] };
  if (test === "$in")
    return { sql: `${column} IN (SELECT value FROM json_each(?))`, values: [list(than)] };
  // Not equal also finds the ones with no value, as in MongoDB.
  if (test === "$ne") return { sql: `${column} IS NOT ?`, values: [stored(than as Plain)] };
  const sign = signs[test];
  if (!sign) throw new RangeError(`${String(test)} isn't a way to compare.`);
  const moment = (sql: string) => (field.kind === "datetime" ? `julianday(${sql})` : sql);
  // A day, or an hour of it, such as "2026-12-01T12", is the moment it starts.
  const when = field.kind === "datetime" ? String(than).replace(/T(\d{2})$/, "T$1:00") : than;
  // Without a value it's neither more nor less, as in a permission.
  return {
    sql: `(${filled} AND ${moment(column)} ${sign} ${moment("?")})`,
    values: [stored(when as Plain)],
  };
}
