import { boolean, type Columns, json, number, oneOf, text } from "@contentflurry/query";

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
