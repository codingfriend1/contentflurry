import { Compare, type Test } from "./compare.ts";
import {
  type Columns,
  createSql,
  inCode,
  inSql,
  type NewRow,
  type Row,
  type Settings,
  type Table,
} from "./table.ts";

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

/** What to look for: a value for each column, or a way to compare it, such as `over(5)`. */
export type Find<R> = { [K in keyof R]?: NonNullable<R[K]> | Compare<NonNullable<R[K]>> };

/** A number to add to what's there, such as `plus(1)`. */
export class Plus {
  readonly amount: number;
  constructor(amount: number) {
    this.amount = amount;
  }
}
export const plus = (amount: number) => new Plus(amount);
type Change<R> = { [K in keyof R]?: R[K] | (R[K] extends number ? Plus : never) };

interface Parts {
  /** Any of these, each a list of tests that must all be true. */
  any: readonly { sql: string; values: readonly Value[] }[] | null;
  only: readonly string[];
  order: string;
  limit: number | null;
  skip: number;
}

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
    return [...this.each()];
  }
  /** One row at a time, for when there may be many, or you stop early. */
  *each(): Generator<R> {
    const { only, order, limit, skip } = this.parts;
    const { sql, values } = this.where();
    const rows = this.db
      .prepare(
        `SELECT ${only.map(inSql).join(", ")} FROM ${this.table}${sql}${order}${limit === null ? "" : ` LIMIT ${limit} OFFSET ${skip}`}`,
      )
      .iterate(...values) as Iterable<Record<string, Value>>;
    for (const row of rows)
      yield Object.fromEntries(
        only.map((key) => {
          const stored = row[inSql(key)] ?? null;
          return [key, stored === null ? null : this.columns[key]?.read(stored)];
        }),
      ) as R;
  }
  first(): R | null {
    return this.limit(1, this.parts.skip).all()[0] ?? null;
  }
  count(): number {
    const { sql, values } = this.where();
    const row = this.db.prepare(`SELECT count(*) AS n FROM ${this.table}${sql}`).get(...values);
    return (row as { n: number }).n;
  }
  /** Whether there are any. */
  any(): boolean {
    const { sql, values } = this.where();
    return (
      this.db.prepare(`SELECT 1 FROM ${this.table}${sql} LIMIT 1`).get(...values) !== undefined
    );
  }

  /** Change the rows found, and say how many there were. */
  set(change: Change<Row<C>>): number {
    const { sql, values } = this.picked("change");
    const entries = Object.entries(change).filter(([, value]) => value !== undefined);
    if (!entries.length) return 0;
    const sets = entries.map(([key, value]) => {
      const column = this.column(key);
      return value instanceof Plus ? `${column} = ${column} + ?` : `${column} = ?`;
    });
    const to = entries.map(([key, value]) =>
      value instanceof Plus ? value.amount : this.stored(key, value),
    );
    const statement = this.db.prepare(`UPDATE ${this.table} SET ${sets.join(", ")}${sql}`);
    return Number(statement.run(...to, ...values).changes);
  }
  /** Delete the rows found, and say how many there were. */
  remove(): number {
    const { sql, values } = this.picked("remove");
    return Number(this.db.prepare(`DELETE FROM ${this.table}${sql}`).run(...values).changes);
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
    const keys = Object.keys(this.columns).filter(isKey).map(inSql);
    const changed = given
      .filter((key) => !isKey(key))
      .map((key) => `${this.column(key)} = excluded.${inSql(key)}`);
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
      this.db
        .prepare(
          `${insert} INTO ${this.table} (${names.join(", ")}) VALUES (${marks.join(", ")})${conflict}`,
        )
        .run(...entries.map(([key, value]) => this.stored(key, value))).changes,
    );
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
    return inSql(key);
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
        throw new Error(`Say what ${this.name}.${key} should be, or use \`empty\`.`);
      if (!(wanted instanceof Compare)) {
        add("= ?", wanted);
        continue;
      }
      const test = wanted as Test<unknown>;
      if (test.empty !== undefined) add(test.empty ? "IS NULL" : "IS NOT NULL");
      if (test.not !== undefined) add("IS NOT ?", test.not);
      if (test.over !== undefined) add("> ?", test.over);
      if (test.under !== undefined) add("< ?", test.under);
      if (test.atLeast !== undefined) add(">= ?", test.atLeast);
      if (test.atMost !== undefined) add("<= ?", test.atMost);
      if (test.between) add("BETWEEN ? AND ?", ...test.between);
      if (test.oneOf) {
        // One value however long the list is, since a statement can have only so many.
        tests.push(`${column} IN (SELECT value FROM json_each(?))`);
        values.push(JSON.stringify(test.oneOf.map((value) => this.stored(key, value))));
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

type Tables = Readonly<Record<string, Table>>;
/** Every table, ready to ask: `db.sessions.find({ … })`, and settings: `db.mailSettings.get()`. */
export type Bound<T extends Tables> = {
  readonly [K in keyof T]: T[K] extends Settings<infer C>
    ? Saved<C>
    : T[K] extends Table<infer C>
      ? Query<C>
      : never;
};
export function bind<T extends Tables>(db: Connection, tables: T): Bound<T> {
  return Object.fromEntries(
    Object.entries(tables).map(([name, described]) => [
      name,
      "once" in described
        ? new Saved(db, name, described.columns)
        : new Query(db, name, described.columns),
    ]),
  ) as Bound<T>;
}

/**
 * Rows for a question in SQL, about several tables. Names come back as code writes them, and values
 * as they're stored: 1 for yes, and JSON as text.
 */
export const ask =
  (db: Connection) =>
  <R>(sql: string, ...values: Value[]): R[] =>
    (db.prepare(sql).all(...values) as Record<string, Value>[]).map(
      (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [inCode(k), v])) as R,
    );

export const schemaOf = (tables: Tables): string =>
  Object.entries(tables)
    .map(([name, described]) => createSql(name, described))
    .join("\n");
