import { covers, type Facts, type Fields, type Operation } from "@contentflurry/authorization";
import type { Asked, Change, Find, Records, Single } from "@contentflurry/query";

type Row = Record<string, unknown>;

/** The one record of a single collection, asked as someone. */
export interface AskedSingle<R> extends Single<R> {
  /** Stops unless `set(change)` would be allowed, without changing anything: for a check before slow work. */
  checkChange(change: Change<R>): void;
}

/** What asking needs to know about a collection. */
export interface Askable {
  /** The field that names whose a record is, so a permission can open “their own”. */
  whose?: string;
  single?: true;
}

/** How a request is checked, for whoever asks: the app's roles, passkeys and errors. */
export interface Checks<A> {
  /** Whether `asker` may do this to the record, or to every record when there's none. */
  holds(asker: A, op: Operation, on: string, record?: Facts): boolean;
  /** The fields `asker` may see or change in the record. */
  fields(asker: A, op: "see" | "write", on: string, record: Facts): Fields;
  /** Whether doing this needs the asker to confirm it's them first, and stops unless they did. */
  confirm(asker: A, op: Operation, on: string, record: Facts, changed: readonly string[]): void;
  /** The error for a request `asker` may not make. */
  refused(asker: A, op: Operation, on: string): Error;
  /** The id that `whose` holds for the asker's own records. */
  idOf(asker: A): string;
}

/**
 * A collection's records, asked as someone: each request is checked before it reaches the table.
 * Which records come back, which fields of them, and which fields a change may touch.
 *
 *     const passkeys = asking(checks, ann, "passkeys", { whose: "personId" }, table);
 *     passkeys.find({ query: { personId: "ann" } });
 */
export function asking<A>(
  checks: Checks<A>,
  asker: A,
  name: string,
  described: Askable & { single?: undefined },
  rows: Records<Row>,
): Records<Row>;
export function asking<A>(
  checks: Checks<A>,
  asker: A,
  name: string,
  described: Askable & { single: true },
  rows: Single<Row>,
): AskedSingle<Row>;
export function asking<A>(
  checks: Checks<A>,
  asker: A,
  name: string,
  described: Askable,
  saved: Records<Row> | Single<Row>,
): Records<Row> | AskedSingle<Row> {
  const { whose } = described;
  const facts = (row: Row): Facts => ({
    by: whose ? [String(row[whose])] : [],
    data: row,
    published: true,
    sharedWith: [],
    teams: [],
  });
  const check = (op: Operation, row: Row, changed: readonly string[] = []) => {
    if (!checks.holds(asker, op, name, facts(row))) throw checks.refused(asker, op, name);
    if (op === "write") {
      const open = checks.fields(asker, "write", name, facts(row));
      if (changed.some((field) => !covers(open, field))) throw checks.refused(asker, op, name);
    }
    if (op !== "read") checks.confirm(asker, op, name, facts(row), changed);
  };
  // Which records they may ask about at all, as a condition the database checks, so a limit counts
  // only those. Each one found is checked again.
  const scope = (op: Operation, query: Find<Row> = {}) => {
    if (checks.holds(asker, op, name)) return query;
    const id = checks.idOf(asker);
    const theirs = whose && checks.holds(asker, op, name, facts({ [whose]: id }));
    // Asking for someone else's is refused, not answered with nothing.
    if (!theirs || (whose in query && query[whose] !== id)) throw checks.refused(asker, op, name);
    return { ...query, [whose]: id };
  };
  // Only the fields they may see come back, and always the id.
  const visible = (row: Row) => {
    const open = checks.fields(asker, "see", name, facts(row));
    return open === "all"
      ? row
      : Object.fromEntries(
          Object.entries(row).filter(([key]) => key === "id" || open.includes(key)),
        );
  };
  if (described.single) {
    const single = saved as Single<Row>;
    const checkChange = (change: Change<Row>) => {
      const now = single.get();
      if (now) check("write", { ...now, ...change }, Object.keys(change));
      else check("create", change, Object.keys(change));
    };
    return {
      get() {
        const now = single.get();
        // Nothing saved yet is still only for those who may see it.
        if (now) check("read", now);
        else if (!checks.holds(asker, "read", name)) throw checks.refused(asker, "read", name);
        return now && visible(now);
      },
      set(change) {
        checkChange(change);
        single.set(change);
      },
      checkChange,
    };
  }
  const rows = saved as Records<Row>;
  const matching = (op: Operation, query: Find<Row>) => {
    const found = rows.find({ query: scope(op, query) });
    for (const row of found) check(op, row);
    return found;
  };
  return {
    find(asked: Asked<Row> = {}) {
      const { fields, ...rest } = asked;
      const found = rows
        .find({ ...rest, query: scope("read", rest.query) })
        .filter((row) => checks.holds(asker, "read", name, facts(row)))
        .map(visible);
      if (!fields) return found;
      const keep = Object.keys(fields);
      return found.map((row) => Object.fromEntries(keep.map((key) => [key, row[key]])));
    },
    get(query) {
      const row = rows.get(query);
      if (row) check("read", row);
      return row && visible(row);
    },
    create(row) {
      check("create", row, Object.keys(row));
      rows.create(row);
    },
    update(query, change) {
      // Checked as it is and as it would be, so nobody can hand a record to someone else.
      for (const row of matching("write", query))
        check("write", { ...row, ...change }, Object.keys(change));
      return rows.update(query, change);
    },
    remove(query) {
      matching("delete", query);
      return rows.remove(query);
    },
  };
}

/** Records asked for again on each request, so each one is checked as it's made. */
export function askedEachTime<R>(make: () => Records<R>): Records<R> {
  return {
    find: (asked) => make().find(asked),
    get: (query) => make().get(query),
    create: (row) => make().create(row),
    update: (query, change) => make().update(query, change),
    remove: (query) => make().remove(query),
  };
}
