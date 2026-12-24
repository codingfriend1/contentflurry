import type { Column, Columns, Row } from "@contentflurry/query";
import type { FieldDef, Holds, KeptOf } from "@contentflurry/schema";
import type { Purpose } from "../data/personal-data.ts";
import {
  boolean,
  json,
  number,
  oneOf,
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
  /** Fields that say nothing about anyone, such as when a code runs out, for the Privacy page. */
  notAboutPeople?: readonly string[];
  /** Fields to find records by quickly. */
  index?: readonly string[];
  /**
   * The fields a record is found by, together, such as a team and a person in it. Without it, each
   * record has an `id`.
   */
  key?: readonly string[];
  /** Fields that name a record of another table, which takes this one with it when it goes. */
  partOf?: Readonly<Record<string, string>>;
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
    reference: text,
    number: number,
    boolean: boolean,
    json: json,
  };
  // One of a few words, which the database also refuses any other of. Several are a list.
  const make =
    field.kind === "choice"
      ? field.many
        ? json
        : () => oneOf(...Object.keys(field.choices)) as AnyColumn
      : kinds[field.kind];
  if (!make || (field.kind !== "choice" && "many" in field && field.many))
    throw new Error(`A record's ${name} can't be a ${field.kind} field yet.`);
  let column = make();
  if (field.unique) column = column.unique() as AnyColumn;
  const given = "default" in field ? field.default : undefined;
  if (given !== undefined) return column.default(given);
  return field.required ? column : column.optional();
}

/** The column a field is kept in: never empty when it has a default or is required. */
type ColumnFor<F> =
  KeptOf<F> extends "default"
    ? Column<Holds<F>, false>
    : KeptOf<F> extends "required"
      ? Column<Holds<F>, true>
      : Column<Holds<F> | null, false>;
export type ColumnsOf<C extends Collection> = (C extends { key: readonly string[] }
  ? unknown
  : { id: Column<string, true> }) & {
  -readonly [K in keyof C["fields"]]: ColumnFor<C["fields"][K]>;
};
/** What a record of the collection holds. */
export type RecordOf<C extends Collection> = Row<ColumnsOf<C>>;

/** The table a collection is kept in: an `id` unless it has a `key`, then a column for each field. */
export function tableOf<C extends Collection>(described: C): Table<ColumnsOf<C>> {
  const { key, partOf = {}, notAboutPeople = [] } = described;
  const columns = Object.fromEntries([
    ...(key ? [] : [["id", text().key()]]),
    ...Object.entries(described.fields).map(([name, field]) => {
      let column = columnOf(name, field);
      if (key?.includes(name)) column = column.key();
      const owner = partOf[name];
      if (owner) column = column.partOf(owner);
      return [name, notAboutPeople.includes(name) ? column.about("nothing") : column];
    }),
  ]) as unknown as ColumnsOf<C>;
  return siteTable(
    { columns, index: described.index ?? [] },
    { about: described.about, restore: described.restore },
  );
}
