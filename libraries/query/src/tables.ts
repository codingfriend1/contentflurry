import { ask, type Connection, Query } from "./query.ts";
import { type Records, recordsOf } from "./records.ts";
import { type Columns, fitSql, inSql, type Row, type Table } from "./table.ts";

// Dots tell the parts of a name apart, such as the plugin a collection is from.
const allowed = /^[a-z][a-z0-9_.]*$/;

/**
 * Tables an app describes while it runs, such as one for each collection its plugins bring. Each is
 * made the first time it's asked, and fitted when its description changes: a new column is added, a
 * renamed one keeps what it held, and one that's gone stays.
 *
 *     const tables = new Tables(db, "kind_");
 *     tables.records("plugins.contact.message", { columns: { id: text().key() } }).find();
 */
export class Tables {
  private readonly db: Connection & { exec(sql: string): void };
  /** What each table's name starts with, which tells them from the app's own. */
  private readonly prefix: string;
  /** What each table was fitted to, so it's only looked at again when that changes. */
  private readonly fitted = new Map<string, string>();

  constructor(db: Connection & { exec(sql: string): void }, prefix: string) {
    this.db = db;
    this.prefix = prefix;
  }

  /** A table's rows, made or fitted first. `renamed` says what columns were called before: `[old, new]`. */
  records<C extends Columns>(
    name: string,
    table: Table<C>,
    renamed: readonly (readonly [string, string])[] = [],
  ): Records<Row<C>> {
    const called = this.called(name);
    const now = JSON.stringify([table, renamed]);
    // Looked at again when it isn't there too, such as after a move.
    if (this.fitted.get(called) !== now || !this.has(name)) {
      for (const [old, column] of renamed) {
        const has = this.columns(called);
        if (has.includes(inSql(old)) && !has.includes(inSql(column)))
          this.db.exec(`ALTER TABLE ${called} RENAME COLUMN "${inSql(old)}" TO "${inSql(column)}"`);
      }
      const sql = fitSql(called, table, this.columns(called));
      if (sql) this.db.exec(sql);
      this.fitted.set(called, now);
    }
    return recordsOf(new Query(this.db, called, table.columns));
  }

  /** The names of the tables there are, whether or not the app still describes them. */
  find(): string[] {
    const { prefix } = this;
    return ask(this.db)<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, ?) = ? ORDER BY name",
      prefix.length,
      prefix,
    ).map(({ name }) => name.slice(prefix.length).replaceAll("__", "."));
  }

  has(name: string): boolean {
    const found = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?";
    return allowed.test(name) && ask(this.db)(found, this.called(name)).length > 0;
  }

  /** Whether there's anything in it, even when the app doesn't describe it now. */
  holdsAny(name: string): boolean {
    return this.has(name) && ask(this.db)(`SELECT 1 FROM ${this.called(name)} LIMIT 1`).length > 0;
  }

  /** Give a table another name, with all it holds. */
  move(from: string, to: string): void {
    const called = this.called(to);
    this.db.exec(`ALTER TABLE ${this.called(from)} RENAME TO ${called}`);
    // Its indexes keep their old names, so they're made again under the new one.
    for (const index of ask(this.db)<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL",
      called,
    ))
      this.db.exec(`DROP INDEX "${index.name}"`);
    this.fitted.delete(called);
  }

  /** Delete a table, with all it holds. */
  drop(name: string): void {
    this.db.exec(`DROP TABLE ${this.called(name)}`);
    this.fitted.delete(this.called(name));
  }

  /** `plugins.contact.message` is kept in `kind_plugins__contact__message`. */
  private called(name: string): string {
    if (!allowed.test(name)) throw new Error(`A table can't be called ${name}.`);
    return `${this.prefix}${name.replaceAll(".", "__")}`;
  }

  private columns(called: string): string[] {
    const listed = ask(this.db)<{ name: string }>(
      `SELECT name FROM pragma_table_info('${called}')`,
    );
    return listed.map((c) => c.name);
  }
}
