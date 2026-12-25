import { boolean, type Columns, json, number, oneOf, type Table, text } from "@contentflurry/query";

/** What a field says about how it's kept, whatever else the app's own fields say. */
export interface FieldLike {
  kind: string;
  required?: boolean;
  unique?: boolean;
  default?: unknown;
  many?: boolean;
  choices?: Readonly<Record<string, unknown>>;
}

/** A collection, as far as keeping it goes. */
export interface Described {
  fields: Readonly<Record<string, FieldLike>>;
  /** There's only one record, asked with `get()` and `set()`. */
  single?: true;
  /** The fields a record is found by, together. Without it, each record has an `id`. */
  key?: readonly string[];
  /** Fields that name a record of another table, which takes this one with it when it goes. */
  partOf?: Readonly<Record<string, string>>;
}

// biome-ignore lint/suspicious/noExplicitAny: a column holds whatever its field does
type AnyColumn = Columns[string] & { default(value: any): Columns[string] };

const kinds: Record<string, () => AnyColumn> = {
  text,
  slug: text,
  url: text,
  datetime: text,
  reference: text,
  media: text,
  number,
  richText: json,
  boolean,
  json,
};

/**
 * The column a field is kept in: never empty when it has a default or is required. It's compared as
 * the field is, the way a permission reads it.
 */
export function columnOf(name: string, field: FieldLike): Columns[string] {
  // Several of anything are a list. One of a few words is one the database also refuses any other of.
  const make = field.many
    ? json
    : field.kind === "choice"
      ? () => oneOf(...Object.keys(field.choices ?? {})) as AnyColumn
      : kinds[field.kind];
  if (!make) throw new Error(`A record's ${name} can't be a ${field.kind} field yet.`);
  let column = make().comparedAs({ kind: field.kind, many: field.many }) as AnyColumn;
  if (field.unique) column = column.unique() as AnyColumn;
  if (field.default !== undefined) return column.default(field.default);
  return field.required ? column : column.optional();
}

/**
 * A column for each field, and an `id` unless the collection has a `key` or there's only one record.
 * `more` adds to a field's column, such as what it keeps about people.
 */
export function columnsOf(
  described: Described,
  more: (name: string, column: Columns[string]) => Columns[string] = (_, column) => column,
): Columns {
  const { key, partOf = {} } = described;
  const fields = Object.entries(described.fields).map(([name, field]) => {
    let column = columnOf(name, field);
    if (key?.includes(name)) column = column.key();
    const owner = partOf[name];
    if (owner) column = column.partOf(owner);
    return [name, more(name, column)] as const;
  });
  const id = key || described.single ? [] : [["id", text().key()] as const];
  return Object.fromEntries([...id, ...fields]);
}

/** A field, with what a table wants to know about it besides how it's kept. */
export interface TableField extends FieldLike {
  /** Records are often found by it. */
  indexed?: boolean;
  /** What it was called before. Its column is renamed, so nothing it holds is lost. */
  renamedFrom?: string;
  /** Who it's about, when it's about a person. */
  about?: string;
}
type TableFields = Readonly<Record<string, TableField>>;

// A name a field can have, so it can be a column.
const fieldName = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

/**
 * The table of a collection whose fields can change while the app runs: what every record has
 * (`always`), and a column for each field. A field added later is empty in the records made before
 * it, so each can be. An error says which field can't be a column.
 */
export function openTable(name: string, fields: TableFields, always: Table): Table {
  const columns: Record<string, Columns[string]> = { ...always.columns };
  for (const [field, about] of Object.entries(fields)) {
    if (Object.hasOwn(always.columns, field) || !fieldName.test(field))
      throw new Error(`A field of ${name} can't be called ${field}, which it keeps for itself.`);
    const { default: _, ...kept } = about;
    const column = columnOf(field, { ...kept, required: false, unique: false });
    columns[field] = about.about ? column.about(about.about) : column;
  }
  const indexed = Object.entries(fields)
    .filter(([, f]) => (f.indexed || f.unique || f.kind === "slug") && !f.many)
    .map(([field]) => field);
  return { columns, index: [...(always.index ?? []), ...indexed] };
}

/** `[old, new]` for each field that says what it was called before. */
export const renames = (fields: TableFields): [string, string][] =>
  Object.entries(fields).flatMap(([name, { renamedFrom: old }]) =>
    old && old !== name && !Object.hasOwn(fields, old) ? [[old, name]] : [],
  );

type Values = Record<string, unknown>;

/** A row for a record: a column for each field, empty for the ones it doesn't have. */
export const toRow = (fields: TableFields, data: Values): Values =>
  Object.fromEntries(Object.keys(fields).map((name) => [name, data[name] ?? null]));

/** What a row holds of the fields, without the empty ones and without what every record has. */
export const fromRow = (fields: TableFields, row: Values): Values =>
  Object.fromEntries(
    Object.keys(fields)
      .filter((name) => row[name] !== null && row[name] !== undefined)
      .map((name) => [name, row[name]]),
  );
