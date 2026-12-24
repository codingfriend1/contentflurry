import { covers, type Facts, type Fields, type Operation } from "@contentflurry/authorization";
import {
  type Asked,
  type Change,
  type Find,
  type Records,
  type Single,
  searching,
} from "@contentflurry/query";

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
  /** Columns that always come back with a record anyone may see, such as when it was made. */
  always?: readonly string[];
  /**
   * Throws when a record isn't one the collection keeps, such as a role with a permission that names a
   * table that isn't there. Run on what a change would save, after it's allowed; `before` is the record
   * as it was, or null for a new one.
   */
  check?(row: Row, before: Row | null): void;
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
  /**
   * Which records `asker` may ask about, as conditions any of which opens one: `[{ shared: true },
   * { owner: "ann" }]`, `all` for every record, or none. Each record found is checked again, so a
   * broader answer is safe, only slower.
   */
  opens(asker: A, op: Operation, on: string, whose: string | undefined): readonly Row[] | "all";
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
  // Which records they may ask about at all, as conditions the database checks, so a limit counts
  // only those. Each one found is checked again.
  const scope = (op: Operation, asked: Find<Row> | readonly Find<Row>[] = {}): Find<Row>[] => {
    // Any of several is asked one by one: each is narrowed to what's open the same way.
    if (Array.isArray(asked)) return asked.flatMap((one) => scope(op, one));
    const query = asked as Find<Row>;
    const opens = checks.opens(asker, op, name, whose);
    if (opens === "all") return [query];
    // A condition that asks for something else than the query can't open what it finds.
    const fitting = opens.filter((open) =>
      Object.entries(open).every(([key, value]) => !(key in query) || query[key] === value),
    );
    // Asking for what none of them opens is refused, not answered with nothing.
    if (!fitting.length) throw checks.refused(asker, op, name);
    return fitting.map((open) => ({ ...query, ...open }) as Find<Row>);
  };
  // Only the fields they may see come back, and always the id and what's always shown.
  const always = new Set(["id", ...(described.always ?? [])]);
  const visible = (row: Row) => {
    const open = checks.fields(asker, "see", name, facts(row));
    return open === "all"
      ? row
      : Object.fromEntries(
          Object.entries(row).filter(([key]) => always.has(key) || open.includes(key)),
        );
  };
  if (described.single) {
    const single = saved as Single<Row>;
    const checkChange = (change: Change<Row>) => {
      const now = single.get();
      const next = { ...now, ...change };
      if (now) check("write", next, Object.keys(change));
      else check("create", change, Object.keys(change));
      described.check?.(next, now);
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
  // The records a change reaches, each checked, and the condition that finds exactly those, so the
  // change can't reach one that wasn't checked.
  const matching = (op: Operation, query: Find<Row> | readonly Find<Row>[]) => {
    const scoped = scope(op, query);
    const found = rows.find({ query: scoped });
    for (const row of found) check(op, row);
    return { found, scoped };
  };
  const records: Records<Row> = {
    count(query) {
      // Each one found is checked, as for a list, so the count says what they could open.
      return rows
        .find({ query: scope("read", query) })
        .filter((row) => checks.holds(asker, "read", name, facts(row))).length;
    },
    search(text, fields, asked = {}) {
      return records.find({ ...asked, query: searching(text, fields, asked.query) });
    },
    find(asked: Asked<Row> = {}) {
      const { fields, ...rest } = asked;
      const query = scope("read", rest.query);
      const readable = (row: Row) => checks.holds(asker, "read", name, facts(row));
      // When the conditions can open more than the asker may read, a page counts only what's left
      // after each record is checked. Otherwise the database counts it.
      const broad =
        checks.opens(asker, "read", name, whose) === "all" && !checks.holds(asker, "read", name);
      let found = rows.find({ ...rest, query });
      if ((broad || !found.every(readable)) && (rest.limit !== undefined || rest.skip)) {
        const { limit, skip = 0, ...all } = rest;
        found = rows
          .find({ ...all, query })
          .filter(readable)
          .slice(skip, limit === undefined ? undefined : skip + limit);
      }
      found = found.filter(readable).map(visible);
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
      described.check?.(row, null);
      rows.create(row);
    },
    update(query, change) {
      // Checked as it is and as it would be, so nobody can hand a record to someone else.
      const { found, scoped } = matching("write", query);
      for (const row of found) {
        check("write", { ...row, ...change }, Object.keys(change));
        described.check?.({ ...row, ...change }, row);
      }
      return rows.update(scoped, change);
    },
    remove(query) {
      return rows.remove(matching("delete", query).scoped);
    },
  };
  return records;
}

/** Records asked for again on each request, so each one is checked as it's made. */
export function askedEachTime<R>(make: () => Records<R>): Records<R> {
  return {
    find: (asked) => make().find(asked),
    get: (query) => make().get(query),
    create: (row) => make().create(row),
    update: (query, change) => make().update(query, change),
    remove: (query) => make().remove(query),
    count: (query) => make().count(query),
    search: (text, fields, asked) => make().search(text, fields, asked),
  };
}
