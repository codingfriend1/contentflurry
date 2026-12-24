import type { Field } from "./field-test.ts";

// What SQLite keeps is text and numbers. A column says what code sees instead.
type Stored = string | number | null;

/** One column. Every column needs a value, unless it's `optional` or has a `default`. */
export class Column<T, Needed extends boolean = true> {
  declare readonly type: T;
  declare readonly needed: Needed;
  readonly kind: "TEXT" | "INTEGER";
  readonly save: (value: T) => Stored;
  readonly read: (stored: Stored) => T;
  readonly extra: string;
  readonly isKey: boolean;
  readonly isOptional: boolean;
  /** Who it's about, when that differs from the rest of the table, such as a column with no personal data. */
  readonly purpose: string | undefined;
  /** The field it keeps, when it's compared as that field is: see `comparedAs`. */
  readonly compared: Field | undefined;

  constructor(
    from: Pick<Column<T>, "kind" | "save" | "read"> &
      Partial<Pick<Column<T>, "extra" | "isKey" | "isOptional" | "purpose" | "compared">>,
  ) {
    this.kind = from.kind;
    this.save = from.save;
    this.read = from.read;
    this.extra = from.extra ?? "";
    this.isKey = from.isKey ?? false;
    this.isOptional = from.isOptional ?? false;
    this.purpose = from.purpose;
    this.compared = from.compared;
  }

  private with<U, N extends boolean>(change: object): Column<U, N> {
    return new Column({ ...this, ...change } as never) as unknown as Column<U, N>;
  }
  /** What a row is found by. Several key columns are one key together. */
  key(): Column<T, Needed> {
    return this.with({ isKey: true });
  }
  /** It can be empty, which reads as null. */
  optional(): Column<T | null, false> {
    return this.with({ isOptional: true });
  }
  default(value: T): Column<T, false> {
    const stored = this.save(value);
    const literal = typeof stored === "string" ? `'${stored.replaceAll("'", "''")}'` : stored;
    return this.with({ extra: `${this.extra} DEFAULT ${literal}` });
  }
  unique(): Column<T, Needed> {
    return this.with({ extra: `${this.extra} UNIQUE` });
  }
  /** The row goes when the row it belongs to does. */
  partOf(table: string): Column<T, Needed> {
    const extra = `${this.extra} REFERENCES ${table} (id) ON DELETE CASCADE`;
    return this.with({ extra });
  }
  about(purpose: string): Column<T, Needed> {
    return this.with({ purpose });
  }
  /**
   * Compared the way a permission's `if` reads the field (see `fieldTest`): empty is no value, a
   * missing yes-or-no is no, dates are moments and a list has a value when one of its values does.
   */
  comparedAs(field: Field): Column<T, Needed> {
    return this.with({ compared: field });
  }
}

const same = {
  save: (value: unknown) => value as Stored,
  read: (stored: Stored) => stored as never,
};
export const text = () => new Column<string>({ kind: "TEXT", ...same });
/** A whole number. */
export const number = () => new Column<number>({ kind: "INTEGER", ...same });
/** A moment, as the text `toISOString()` gives, so sorting by it is sorting by time. */
export const time = text;
/** One of a few words. The database refuses any other. */
export const oneOf = <const T extends string>(...words: readonly T[]) =>
  new Column<T>({
    kind: "TEXT",
    ...same,
    extra: ` CHECK (@ IN (${words.map((w) => `'${w}'`).join(", ")}))`,
  });
export const boolean = () =>
  new Column<boolean>({
    kind: "INTEGER",
    // Anything else is left as it is, and then refused for not being a number.
    save: (value) => (typeof value === "boolean" ? Number(value) : value),
    read: (stored) => stored === 1,
  });
/** Anything JSON can say. A query can look inside a list with `$has` and `$hasContaining`. */
export const json = <T>() =>
  new Column<T>({
    kind: "TEXT",
    save: (value) => JSON.stringify(value),
    read: (stored) => JSON.parse(String(stored)) as T,
  });

// biome-ignore lint/suspicious/noExplicitAny: a table's columns are of any type.
export type Columns = Readonly<Record<string, Column<any, boolean>>>;
export type Row<C extends Columns> = { [K in keyof C]: C[K]["type"] };
type NeededIn<C extends Columns> = {
  [K in keyof C]: C[K]["needed"] extends true ? K : never;
}[keyof C];
/** A row to add: what has a default or can be empty may be left out. */
export type NewRow<C extends Columns> = Pick<Row<C>, NeededIn<C>> & Partial<Row<C>>;

export interface Table<C extends Columns = Columns> {
  columns: C;
  /** Columns to find rows by quickly. An entry with several is one index. */
  index?: readonly (string | readonly string[])[];
  /** Other statements it needs, such as an index on only some rows. */
  sql?: readonly string[];
}
/** What an app has once, such as how email is set up. In the database it's a table with one row. */
export interface Settings<C extends Columns = Columns> extends Table<C> {
  once: true;
}
/** Columns to find rows by: one, or several together. */
export type IndexOn<C> = (keyof C & string) | readonly (keyof C & string)[];
export const table = <C extends Columns>(
  described: Omit<Table<C>, "index"> & { index?: readonly IndexOn<C>[] },
): Table<C> => described;

/** Describe settings like a table, without a key: there's only one of them. */
export const settings = <C extends Columns>(
  described: Omit<Table<C>, "index" | "sql">,
): Settings<C> => ({
  ...described,
  columns: { id: number().key(), ...described.columns },
  once: true,
});

/** `lastUsedAt` in code is `last_used_at` in the database. */
// Column names come from code, and from the SQL an app writes, so there are only so many of them.
const sqlNames = new Map<string, string>();
const codeNames = new Map<string, string>();

export const inSql = (name: string): string => {
  let named = sqlNames.get(name);
  if (named === undefined) {
    named = name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    sqlNames.set(name, named);
  }
  return named;
};

export const inCode = (name: string): string => {
  let named = codeNames.get(name);
  if (named === undefined) {
    named = name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
    codeNames.set(name, named);
  }
  return named;
};

/**
 * The statements that bring a table to these columns: all of it when there's none yet, and otherwise
 * each column it doesn't have. A column that's added can be empty in the rows already there, and a
 * unique one is an index, since SQLite adds neither a required nor a unique column to a table with
 * rows. Columns it has and these don't stay, with what they hold. Its columns are quoted, so a field
 * can be called a word SQL has, such as `order`.
 */
export function fitSql(name: string, described: Table, has: readonly string[]): string {
  if (!has.length) return createSql(name, described, quoted);
  const called = inSql(name);
  const statements = Object.entries(described.columns).flatMap(([key, column]) => {
    const named = inSql(key);
    if (has.includes(named)) return [];
    if (column.isKey) throw new Error(`A key can't be added to ${called}, which has rows already.`);
    const unique = column.extra.includes(" UNIQUE");
    const extra = column.extra.replace(" UNIQUE", "").replace("@", quoted(key));
    return [
      `ALTER TABLE ${called} ADD COLUMN ${quoted(key)} ${column.kind}${extra}`,
      ...(unique
        ? [`CREATE UNIQUE INDEX ${called}_unique_${named} ON ${called} (${quoted(key)})`]
        : []),
    ];
  });
  const indexes = (described.index ?? []).map((entry) => indexSql(called, entry, quoted, true));
  return [...statements, ...indexes]
    .map(
      (statement) => `${statement};
`,
    )
    .join("");
}

const quoted = (key: string) => `"${inSql(key)}"`;

function indexSql(
  called: string,
  entry: string | readonly string[],
  column: (key: string) => string,
  unlessThere = false,
): string {
  const keys = [entry].flat().map(String);
  const named = keys.map(inSql).join("_");
  return `CREATE INDEX ${unlessThere ? "IF NOT EXISTS " : ""}${called}_by_${named} ON ${called} (${keys.map(column).join(", ")})`;
}

/** The statements that make a table. `column` writes a column's name in them. */
export function createSql(
  name: string,
  { columns, index = [], sql = [] }: Table,
  column: (key: string) => string = inSql,
): string {
  const called = inSql(name);
  const lines = Object.entries(columns).map(([key, described]) => {
    const extra = described.extra.replace("@", column(key));
    return `${column(key)} ${described.kind}${described.isOptional ? "" : " NOT NULL"}${extra}`;
  });
  const keys = Object.keys(columns).filter((key) => columns[key]?.isKey);
  if (keys.length) lines.push(`PRIMARY KEY (${keys.map(column).join(", ")})`);
  return [
    `CREATE TABLE ${called} (\n  ${lines.join(",\n  ")}\n)`,
    ...index.map((entry) => indexSql(called, entry, column)),
    ...sql,
  ]
    .map((statement) => `${statement};\n`)
    .join("");
}
