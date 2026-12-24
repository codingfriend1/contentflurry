import { isTest, signs, type Test } from "./compare.ts";
import { type Comparison, fieldTest } from "./field-test.ts";
import { type Columns, inCode, inSql, type NewRow, type Row } from "./table.ts";

type Value = string | number | null;

/** The part of a database that queries need. */
export interface Connection {
  prepare(sql: string): {
    iterate(...values: Value[]): Iterable<unknown>;
    all(...values: Value[]): unknown[];
    get(...values: Value[]): unknown;
    run(...values: Value[]): { changes: number | bigint };
  };
}

type Statement = ReturnType<Connection["prepare"]>;
const prepared = new WeakMap<Connection, Map<string, Statement>>();
/** Statements kept per SQL. A site asks the same few hundred questions over and over. */
const keep = 500;

/**
 * A statement made once and used again, for what runs to the end in one go. Not for `iterate`: code
 * between two rows could run the same statement again, which would start the first one over.
 */
function statement(db: Connection, sql: string): Statement {
  let kept = prepared.get(db);
  if (!kept) {
    kept = new Map();
    prepared.set(db, kept);
  }
  let made = kept.get(sql);
  if (made) {
    // The ones used last stay.
    kept.delete(sql);
  } else {
    made = db.prepare(sql);
    if (kept.size >= keep) kept.delete(kept.keys().next().value as string);
  }
  kept.set(sql, made);
  return made;
}

/** What to look for: a value for each column, or a way to compare it, such as `{ $gt: 5 }`. */
export type Find<R> = { [K in keyof R]?: NonNullable<R[K]> | Test<NonNullable<R[K]>> };

/** A number to add to what's there, such as `increment(1)`. */
/** Searching for 50% means the characters, not "50 and anything". */
const likeEscaped = (text: unknown): string => String(text).replace(/[\\%_]/g, (c) => `\\${c}`);

export class Increment {
  readonly amount: number;
  constructor(amount: number) {
    this.amount = amount;
  }
}
export const increment = (amount: number) => new Increment(amount);
export type Change<R> = { [K in keyof R]?: R[K] | (R[K] extends number ? Increment : never) };

interface Parts {
  /** Any of these, each a list of tests that must all be true. */
  any: readonly { sql: string; values: readonly Value[] }[] | null;
  only: readonly string[];
  order: string;
  limit: number | null;
  skip: number;
}

const comparisons = new Set(["is", "$in", "$ne", "$gt", "$gte", "$lt", "$lte", "$exists"]);

/** A column's name in a statement, quoted so a field can be called `from` or `order`. */
const quoted = (key: string): string => `"${inSql(key)}"`;

/** Rows of one table. Each step gives a new query, so one can be kept and continued in two ways. */
export class Query<C extends Columns, R = Row<C>> {
  private readonly db: Connection;
  private readonly name: string;
  private readonly columns: C;
  private readonly parts: Parts;

  constructor(db: Connection, name: string, columns: C, parts?: Parts) {
    this.db = db;
    this.name = name;
    this.columns = columns;
    this.parts = parts ?? {
      any: null,
      only: Object.keys(columns),
      order: " ORDER BY rowid",
      limit: null,
      skip: 0,
    };
  }

  /** The rows where all of this is true. With several, the rows where any of them is. */
  find(...any: readonly [Find<Row<C>>, ...Find<Row<C>>[]]): Query<C, R> {
    if (this.parts.any) throw new Error(`Say what to find in ${this.name} only once.`);
    return this.next({ any: any.map((where) => this.tests(where)) });
  }
  /** Every row, said out loud, because `set` and `remove` need to know which rows. */
  every(): Query<C, R> {
    return this.next({ any: [{ sql: "1", values: [] }] });
  }

  /** Rows with the same value come newest first too. */
  newest(column: keyof C & string): Query<C, R> {
    return this.by(`${this.column(column)} DESC`, "rowid DESC");
  }
  /** Also for names, from A to Z. */
  oldest(column: keyof C & string): Query<C, R> {
    return this.by(this.column(column), "rowid");
  }
  /**
   * By several columns, the first first: `sorted([["place", 1], ["date", -1]])`. Rows that are the
   * same in all of them come in the order of the last.
   */
  sorted(by: readonly (readonly [keyof C & string, 1 | -1])[]): Query<C, R> {
    const last = by.at(-1);
    if (!last) throw new Error("Sort by at least one column.");
    return this.by(
      ...by.map(([column, way]) => `${this.column(column)}${way === 1 ? "" : " DESC"}`),
      last[1] === 1 ? "rowid" : "rowid DESC",
    );
  }
  limit(rows: number, skip = 0): Query<C, R> {
    for (const n of [rows, skip])
      if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${n} isn't a number of rows.`);
    return this.next({ limit: rows, skip });
  }
  /** Read only these columns, such as when the others are large. */
  only<K extends keyof C & string>(...columns: K[]): Query<C, Pick<Row<C>, K>> {
    for (const column of columns) this.column(column);
    return this.next({ only: columns }) as unknown as Query<C, Pick<Row<C>, K>>;
  }

  /** In the order they were added, unless you choose another. */
  all(): R[] {
    const { sql, values } = this.select();
    return (statement(this.db, sql).all(...values) as Record<string, Value>[]).map((row) =>
      this.read(row),
    );
  }
  /** One row at a time, for when there may be many, or you stop early. */
  *each(): Generator<R> {
    const { sql, values } = this.select();
    const rows = this.db.prepare(sql).iterate(...values) as Iterable<Record<string, Value>>;
    for (const row of rows) yield this.read(row);
  }
  first(): R | null {
    return this.limit(1, this.parts.skip).all()[0] ?? null;
  }
  count(): number {
    const { sql, values } = this.where();
    const row = statement(this.db, `SELECT count(*) AS n FROM ${this.table}${sql}`).get(...values);
    return (row as { n: number }).n;
  }
  /** Whether there are any. */
  any(): boolean {
    const { sql, values } = this.where();
    return (
      statement(this.db, `SELECT 1 FROM ${this.table}${sql} LIMIT 1`).get(...values) !== undefined
    );
  }

  /** Change the rows found, and say how many there were. */
  set(change: Change<Row<C>>): number {
    const { sql, values } = this.picked("change");
    const entries = Object.entries(change).filter(([, value]) => value !== undefined);
    if (!entries.length) return 0;
    const sets = entries.map(([key, value]) => {
      const column = this.column(key);
      return value instanceof Increment ? `${column} = ${column} + ?` : `${column} = ?`;
    });
    const to = entries.map(([key, value]) =>
      value instanceof Increment ? value.amount : this.stored(key, value),
    );
    const update = statement(this.db, `UPDATE ${this.table} SET ${sets.join(", ")}${sql}`);
    return Number(update.run(...to, ...values).changes);
  }
  /** Delete the rows found, and say how many there were. */
  remove(): number {
    const { sql, values } = this.picked("remove");
    return Number(statement(this.db, `DELETE FROM ${this.table}${sql}`).run(...values).changes);
  }

  /** Add a row. One with the same key is an error. */
  add(row: NewRow<C>): void {
    this.insert(row);
  }
  /** Add a row, unless there's one with the same key. Says whether it was added. */
  addOnce(row: NewRow<C>): boolean {
    return this.insert(row, " ON CONFLICT DO NOTHING") > 0;
  }
  /** Add a row, or change the one with the same key. Columns left out keep what they have, so name the ones to clear. */
  put(row: NewRow<C>): void {
    const isKey = (key: string) => this.columns[key]?.isKey;
    const given = Object.keys(row).filter((key) => row[key as keyof typeof row] !== undefined);
    const keys = Object.keys(this.columns).filter(isKey).map(quoted);
    const changed = given
      .filter((key) => !isKey(key))
      .map((key) => `${this.column(key)} = excluded.${quoted(key)}`);
    this.insert(
      row,
      ` ON CONFLICT (${keys.join(", ")}) DO ${changed.length ? `UPDATE SET ${changed.join(", ")}` : "NOTHING"}`,
    );
  }

  /** For settings: the row with the same key goes, with all it had. */
  replace(row: NewRow<C>): void {
    this.insert(row, "", "INSERT OR REPLACE");
  }

  private insert(row: NewRow<C>, conflict = "", insert = "INSERT"): number {
    const entries = Object.entries(row).filter(([, value]) => value !== undefined);
    const names = entries.map(([key]) => this.column(key));
    const marks = names.map(() => "?");
    return Number(
      statement(
        this.db,
        `${insert} INTO ${this.table} (${names.join(", ")}) VALUES (${marks.join(", ")})${conflict}`,
      ).run(...entries.map(([key, value]) => this.stored(key, value))).changes,
    );
  }

  private select(): { sql: string; values: Value[] } {
    const { only, order, limit, skip } = this.parts;
    const { sql, values } = this.where();
    return {
      sql: `SELECT ${only.map(quoted).join(", ")} FROM ${this.table}${sql}${order}${limit === null ? "" : ` LIMIT ${limit} OFFSET ${skip}`}`,
      values,
    };
  }
  private read(row: Record<string, Value>): R {
    const out: Record<string, unknown> = {};
    for (const key of this.parts.only) {
      const stored = row[inSql(key)] ?? null;
      out[key] = stored === null ? null : this.columns[key]?.read(stored);
    }
    return out as R;
  }
  private get table(): string {
    return inSql(this.name);
  }
  private next(change: Partial<Parts>): Query<C, R> {
    return new Query<C, R>(this.db, this.name, this.columns, { ...this.parts, ...change });
  }
  private by(...columns: string[]): Query<C, R> {
    return this.next({ order: ` ORDER BY ${columns.join(", ")}` });
  }
  /** Only a column that was described, so a name from outside can't become part of the statement. */
  private column(key: string): string {
    if (!Object.hasOwn(this.columns, key)) throw new Error(`${this.name} has no column ${key}.`);
    return quoted(key);
  }
  private stored(key: string, value: unknown): Value {
    const column = this.columns[key];
    if (value === null && column?.isOptional) return null;
    const stored = value === null ? null : column?.save(value);
    const is = typeof stored;
    if (is !== (column?.kind === "TEXT" ? "string" : "number"))
      throw new Error(`${this.name}.${key} can't be ${value === null ? "empty" : typeof value}.`);
    return stored as Value;
  }

  private tests(where: Find<Row<C>>): { sql: string; values: Value[] } {
    const tests: string[] = [];
    const values: Value[] = [];
    for (const [key, wanted] of Object.entries(where)) {
      const column = this.column(key);
      const add = (sql: string, ...from: unknown[]) => {
        tests.push(`${column} ${sql}`);
        values.push(...from.map((value) => this.stored(key, value)));
      };
      // Something that went missing must not turn into "any".
      if (wanted === undefined || wanted === null)
        throw new Error(`Say what ${this.name}.${key} should be, or { $exists: false }.`);
      const compared = this.columns[key]?.compared;
      const asField = Object.entries(isTest(wanted) ? wanted : { is: wanted });
      if (compared && asField.every(([test]) => comparisons.has(test))) {
        for (const [test, than] of asField) {
          if (than === undefined)
            throw new Error(`${this.name}.${key} has nothing to compare with.`);
          const { sql, values: more } = fieldTest(column, compared, test as Comparison, than);
          tests.push(sql);
          values.push(...more);
        }
        continue;
      }
      if (!isTest(wanted)) {
        add("= ?", wanted);
        continue;
      }
      for (const [test, than] of Object.entries(wanted)) {
        // Left out on purpose or by mistake, it must not turn into "any" either.
        if (than === undefined) throw new Error(`${this.name}.${key} has nothing to compare with.`);
        if (test === "$exists") add(than ? "IS NOT NULL" : "IS NULL");
        else if (test === "$contains") {
          tests.push(`${column} LIKE ? ESCAPE '\\'`);
          values.push(`%${likeEscaped(than)}%`);
        } else if (test === "$startsWith" || test === "$notStartsWith") {
          const starts = [than].flat();
          if (!starts.length) throw new Error(`${this.name}.${key} has nothing to start with.`);
          const any = starts.map(() => `${column} LIKE ? ESCAPE '\\'`).join(" OR ");
          tests.push(test === "$startsWith" ? `(${any})` : `(${column} IS NULL OR NOT (${any}))`);
          values.push(...starts.map((start) => `${likeEscaped(start)}%`));
        } else if (test === "$in" || test === "$nin") {
          // One value however long the list is, since a statement can have only so many.
          const listed = `${column} IN (SELECT value FROM json_each(?))`;
          tests.push(test === "$in" ? listed : `(${column} IS NULL OR NOT ${listed})`);
          values.push(JSON.stringify((than as unknown[]).map((value) => this.stored(key, value))));
        } else if (test === "$has") {
          tests.push(`EXISTS (SELECT 1 FROM json_each(${column}) WHERE value = ?)`);
          values.push(than as Value);
        } else if (test === "$hasContaining") {
          tests.push(`EXISTS (SELECT 1 FROM json_each(${column}) WHERE value LIKE ? ESCAPE '\\')`);
          values.push(`%${likeEscaped(than)}%`);
        } else {
          const sign = Object.hasOwn(signs, test) && signs[test as keyof typeof signs];
          if (!sign) throw new Error(`${test} isn't a way to compare ${this.name}.${key}.`);
          add(`${sign} ?`, than);
        }
      }
    }
    if (!tests.length) throw new Error(`Say what to find in ${this.name}, or use every().`);
    return { sql: tests.join(" AND "), values };
  }
  private where(): { sql: string; values: Value[] } {
    const { any } = this.parts;
    if (!any) return { sql: "", values: [] };
    const sql = any.length === 1 ? any[0]?.sql : any.map((t) => `(${t.sql})`).join(" OR ");
    return { sql: ` WHERE ${sql}`, values: any.flatMap((t) => t.values) };
  }
  private picked(what: string): { sql: string; values: Value[] } {
    if (!this.parts.any) throw new Error(`Say which rows of ${this.name} to ${what}, or every().`);
    if (this.parts.limit !== null) throw new Error(`limit() doesn't work with a ${what}.`);
    return this.where();
  }
}

/** Settings: something the site has once, or not at all. */
export class Saved<C extends Columns> {
  private readonly rows: Query<C>;

  constructor(db: Connection, name: string, columns: C) {
    this.rows = new Query(db, name, columns);
  }

  /** What was saved, or null when nothing was. */
  get(): Row<C> | null {
    const row = this.rows.first();
    if (row) delete (row as { id?: number }).id;
    return row;
  }
  /** Save all of it. What you leave out is empty again, or has its default. */
  save(values: NewRow<C>): void {
    this.rows.replace({ ...values, id: 1 });
  }
  /** Change some of it, if it was saved. */
  set(change: Change<Row<C>>): void {
    this.rows.every().set(change);
  }
  remove(): void {
    this.rows.every().remove();
  }
}

/**
 * Rows for a question in SQL, about several tables. Names come back as code writes them, and values
 * as they're stored: 1 for yes, and JSON as text.
 */
export const ask =
  (db: Connection) =>
  <R>(sql: string, ...values: Value[]): R[] =>
    (statement(db, sql).all(...values) as Record<string, Value>[]).map(
      (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [inCode(k), v])) as R,
    );
