export type Plain = string | number | boolean;

/**
 * Ways to compare, in MongoDB's words: `{ $gt: 5 }`. They're plain data, so a role can keep them as
 * they are. Several in one must all be true.
 */
export interface Test<T = Plain> {
  $gt?: T;
  $gte?: T;
  $lt?: T;
  $lte?: T;
  $in?: readonly T[];
  /** None of these. A row without a value is none of them too. */
  $nin?: readonly T[];
  $ne?: T;
  /** Whether there's a value at all. */
  $exists?: boolean;
  /** Text that has this in it, whatever its case, for searching. */
  $contains?: string;
  /** Text that starts with this, or with any of these. */
  $startsWith?: string | readonly string[];
  /** Text that starts with none of these, or that's empty. */
  $notStartsWith?: string | readonly string[];
  /** A list that has this in it, such as a tag. */
  $has?: Plain;
  /** A list with something in it that has this text in it, whatever its case. */
  $hasContaining?: string;
}

/** In SQL. `IS NOT` also finds rows without a value, as `$ne` should. */
export const signs = { $gt: ">", $gte: ">=", $lt: "<", $lte: "<=", $ne: "IS NOT" };

/** Whether this is a comparison, and not a value to look for. */
export const isTest = (wanted: unknown): wanted is Test<unknown> =>
  typeof wanted === "object" &&
  wanted !== null &&
  Object.keys(wanted).some((key) => key.startsWith("$"));

/** Whether there's a comparison anywhere in it. */
export const holdsTest = (sent: unknown): boolean =>
  isTest(sent) ||
  (typeof sent === "object" && sent !== null && Object.values(sent).some(holdsTest));

/**
 * JSON someone sent, refused when it holds a comparison. A visitor could otherwise send `{"$ne": ""}`
 * where a code belongs, and it would be read as "anything". Use it wherever JSON arrives.
 */
export function onlyValues<T>(sent: T): T {
  if (holdsTest(sent)) throw new Error("Names that start with $ can't be sent here.");
  return sent;
}
