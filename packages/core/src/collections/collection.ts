import type { Columns } from "@contentflurry/query";
import type { FieldDef } from "@contentflurry/schema";
import type { Purpose } from "../data/personal-data.ts";
import {
  boolean,
  json,
  number,
  type Restore,
  siteTable,
  type Table,
  text,
} from "../query/table.ts";

/**
 * Something the site keeps, described with the same fields as content (D-253). Without `versions` or
 * `languages` it's kept as a plain table: one current value per record, nothing else.
 */
export interface Collection {
  one: string;
  label: string;
  fields: Readonly<Record<string, FieldDef>>;
  /** The field that names the person a record belongs to, so a role can open “their own”. */
  whose?: string;
  /** Left out of the admin. It says nothing about who may read it: only roles do. */
  admin?: { hidden?: boolean };
  /** What it keeps about people, from the list on the Privacy page, or `nothing`. */
  about: Purpose;
  restore: Restore;
  /** Fields to find records by quickly. */
  index?: readonly string[];
}

export const collection = <C extends Collection>(described: C): C => described;

// biome-ignore lint/suspicious/noExplicitAny: a column holds whatever its field does
type AnyColumn = Columns[string] & { default(value: any): Columns[string] };

function columnOf(name: string, field: FieldDef): Columns[string] {
  const kinds: Record<string, () => AnyColumn> = {
    text: text,
    slug: text,
    url: text,
    datetime: text,
    choice: text,
    reference: text,
    number: number,
    boolean: boolean,
    json: json,
  };
  const make = kinds[field.kind];
  if (!make || ("many" in field && field.many))
    throw new Error(`A record's ${name} can't be a ${field.kind} field yet.`);
  let column = make();
  if (field.unique) column = column.unique() as AnyColumn;
  const given = "default" in field ? field.default : undefined;
  if (given !== undefined) return column.default(given);
  return field.required ? column : column.optional();
}

/** The table a collection is kept in: an `id`, then a column for each field. */
export function tableOf(described: Collection): Table {
  const columns = Object.fromEntries([
    ["id", text().key()],
    ...Object.entries(described.fields).map(([name, field]) => [name, columnOf(name, field)]),
  ]) as Columns;
  return siteTable(
    { columns, index: described.index ?? [] },
    { about: described.about, restore: described.restore },
  );
}
