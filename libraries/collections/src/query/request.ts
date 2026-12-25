import { isRecord, type Request } from "./serve.ts";

/*
 * What a request says, read once and the same way for every collection. The code that sent it wasn't
 * checked, so each part is what it should be before anything uses it, or a sentence says why not.
 */

/** Makes the app's own error from a sentence. */
type Wrong = (reason: string) => Error;

/** What a list is asked, once it's known to be what it should be. */
export interface ReadOptions {
  query: Request;
  /** Each field to sort by, the first deciding first: `1` for the least first, `-1` for the most. */
  sort: [field: string, way: 1 | -1][];
  limit?: number;
  skip?: number;
}

/** The `query`, `sort`, `limit` and `skip` of a request. */
export function readOptions(options: Request, wrong: Wrong): ReadOptions {
  const { query = {}, sort = {}, limit, skip } = options;
  if (!isRecord(query)) throw wrong("`query` isn't an object");
  if (!isRecord(sort)) throw wrong("`sort` isn't an object, such as { publishedAt: -1 }");
  for (const [field, way] of Object.entries(sort))
    if (way !== 1 && way !== -1) throw wrong(`\`sort.${field}\` is 1 or -1`);
  const whole = (name: string, n: unknown): number | undefined => {
    if (n === undefined || (Number.isInteger(n) && (n as number) >= 0)) return n as number;
    throw wrong(`\`${name}\` isn't a whole number`);
  };
  const most = whole("limit", limit);
  const past = whole("skip", skip);
  return {
    query,
    sort: Object.entries(sort) as ReadOptions["sort"],
    ...(most === undefined ? {} : { limit: most }),
    ...(past === undefined ? {} : { skip: past }),
  };
}

/** The fields that `fields` brings, out of `all`, or null for every one. */
export function chosenFields(
  fields: unknown,
  all: readonly string[],
  wrong: Wrong,
): string[] | null {
  if (fields === undefined) return null;
  if (!isRecord(fields) || !Object.values(fields).every((v) => typeof v === "boolean"))
    throw wrong("`fields` says true or false for each, such as { title: true }");
  const only = Object.keys(fields).filter((name) => fields[name]);
  return only.length ? only : all.filter((name) => fields[name] !== false);
}

/**
 * What `upsert` looks for, which a new record gets too, so it's found the next time. Each has to be a
 * plain value a record can be given. The ones in `never` can't be, such as an `id`.
 */
export function upsertQuery(which: unknown, never: readonly string[], wrong: Wrong): Request {
  const query = isRecord(which) ? which.query : undefined;
  if (!isRecord(query) || !Object.keys(query).length)
    throw wrong('say what it has, such as { query: { slug: "soup" } }');
  for (const [name, value] of Object.entries(query)) {
    if (never.includes(name))
      throw wrong(`a new one can't be given its \`${name}\`, so look for it by a field`);
    if (!["string", "number", "boolean"].includes(typeof value))
      throw wrong(`\`${name}\` has to be a plain value, since a new one gets it too`);
  }
  return query;
}
