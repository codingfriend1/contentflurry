import type { Change, Find, Query, Saved } from "./query.ts";
import type { Columns, NewRow, Row } from "./table.ts";

/** What to find, in the words a content API uses: `{ query, sort, limit, fields }`. */
export interface Asked<R> {
  /** What to find. Several are any of them: `[{ shared: true }, { owner: "ann" }]`. */
  query?: Find<R> | readonly Find<R>[];
  /** One column: `{ createdAt: 1 }` is oldest first, `-1` newest first. */
  sort?: Partial<Record<keyof R & string, 1 | -1>>;
  limit?: number;
  /** Leave out this many first, for the next page. */
  skip?: number;
  /** Only these columns: `{ name: true }`. */
  fields?: Partial<Record<keyof R & string, true>>;
}

/**
 * The rows of one table, asked with `find`, `get`, `create`, `update` and `remove`, the words a
 * content API uses, so code reads the same whatever it asks. It checks nothing: whoever hands it out
 * decides who may ask.
 */
export interface Records<R> {
  find(asked?: Asked<R>): R[];
  /** The one row that fits, or null. */
  get(query: Find<R>): R | null;
  create(row: Partial<R>): void;
  /** Changes every row that fits any of them, and says how many. A number can be added to: `increment(1)`. */
  update(query: Find<R> | readonly Find<R>[], change: Change<R>): number;
  /** Removes every row that fits any of them, and says how many. */
  remove(query: Find<R> | readonly Find<R>[]): number;
  /** How many rows fit any of them. */
  count(query?: Find<R> | readonly Find<R>[]): number;
  /** The rows that have `text` in any of `fields`, whatever its case, and fit the rest of what's asked. */
  search(text: string, fields: readonly (keyof R & string)[], asked?: Asked<R>): R[];
}

/**
 * What to find for a search: each of what's asked, with `text` in one of `fields`.
 * `{ status: "live" }` searched for "cat" in title and body is two: live with "cat" in the title, or in
 * the body.
 */
export function searching<R>(
  text: string,
  fields: readonly (keyof R & string)[],
  query: Find<R> | readonly Find<R>[] = {},
): Find<R>[] {
  if (!fields.length) throw new Error("Search at least one field.");
  const any = (Array.isArray(query) ? query : [query]) as Find<R>[];
  return any.flatMap((one) =>
    fields.map((field) => ({ ...one, [field]: { $contains: text } }) as Find<R>),
  );
}

/** A table's rows as `Records`. */
export function recordsOf<C extends Columns>(rows: Query<C>): Records<Row<C>> {
  const fitting = (query: Find<Row<C>> | readonly Find<Row<C>>[] = {}) => {
    const any = Array.isArray(query) ? query : [query];
    // Something empty fits every row, so any of several does too.
    if (!any.length) throw new Error("Find any of at least one.");
    return any.some((one) => !Object.keys(one).length)
      ? rows.every()
      : rows.find(...(any as [Find<Row<C>>, ...Find<Row<C>>[]]));
  };
  return {
    find({ query, sort, limit, skip, fields } = {}) {
      let found = fitting(query);
      const order = Object.entries(sort ?? {}) as [keyof C & string, 1 | -1][];
      if (order.length > 1) throw new Error("Sort by one column.");
      const [by] = order;
      if (by) found = by[1] === 1 ? found.oldest(by[0]) : found.newest(by[0]);
      if (limit !== undefined || skip) found = found.limit(limit ?? Number.MAX_SAFE_INTEGER, skip);
      const only = Object.keys(fields ?? {}) as (keyof C & string)[];
      return (only.length ? found.only(...only).all() : found.all()) as Row<C>[];
    },
    get: (query) => {
      const found = fitting(query).limit(2).all();
      if (found.length > 1) throw new Error("More than one row fits.");
      return found[0] ?? null;
    },
    create: (row) => rows.add(row as NewRow<C>),
    update: (query, change) => fitting(query).set(change as Change<Row<C>>),
    remove: (query) => fitting(query).remove(),
    count: (query) => fitting(query).count(),
    search(text, fields, asked = {}) {
      return this.find({ ...asked, query: searching(text, fields, asked.query) });
    },
  };
}

/** Something there's only one of, such as settings, asked with `get` and `set`. */
export interface Single<R> {
  /** What was saved, or null when nothing was. */
  get(): R | null;
  /** Change some of it. The first time, what's left out has its default. */
  set(change: Change<R>): void;
}

/** Settings as a `Single`. */
export function singleOf<C extends Columns>(saved: Saved<C>): Single<Row<C>> {
  return {
    get: () => saved.get(),
    set(change) {
      if (saved.get()) saved.set(change);
      else saved.save(change as NewRow<C>);
    },
  };
}
