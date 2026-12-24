import type { Column, Columns, Row, Settings } from "@contentflurry/query";
import type { FieldDef, Holds, KeptOf } from "@contentflurry/schema";
import type { Purpose } from "../data/personal-data.ts";
import {
  boolean,
  json,
  number,
  oneOf,
  type Restore,
  settings,
  siteTable,
  type Table,
  text,
} from "../query/table.ts";

/**
 * Something the site keeps, described with the same fields as content (D-253). Without `drafts` or
 * `languages` it's kept as a plain table: one current value per record, nothing else.
 */
export interface Collection {
  one: string;
  label: string;
  fields: Readonly<Record<string, FieldDef>>;
  /** The field that names the person a record belongs to, so a role can open “their own”. */
  whose?: string;
  /**
   * Who looks after it: people in the admin, with a form made from its fields (the default), a
   * plugin's own pages, or only the site's own code, so the admin never lists it. It says nothing
   * about who may read it: only roles do.
   */
  managedBy?: "admin" | "plugin" | "internal";
  /** There's only one, such as settings, asked with `get()` and `set()`. */
  single?: true;
  /** What it keeps about people, from the list on the Privacy page, or `nothing`. */
  about: Purpose;
  /**
   * What restoring a backup does with it: `true` brings it back as it was, `false` leaves it as it is
   * now. The site's own tables also say `never` or `members` (see `Restore`).
   */
  restore: Restore | boolean;
  /**
   * Fields of one-of-a-kind collections that a restore treats otherwise than the rest, such as
   * `{ approved: true }` in one that's otherwise left as it is. The site's own also say `never` or
   * `members`.
   */
  fieldsRestore?: Readonly<Record<string, Restore | boolean>>;
  /**
   * Fields that keep something else about people than the rest, for the Privacy page: `nothing` for
   * one that says nothing about anyone, such as when a code runs out.
   */
  fieldsAbout?: Readonly<Record<string, Purpose>>;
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

const restoring = (way: Restore | boolean): Restore =>
  way === true ? "replace" : way === false ? "keep" : way;

/** How a restore treats each field that it treats otherwise than the rest, or a mistake. */
function restoreFieldsOf(described: Collection): Record<string, Restore> | undefined {
  const given = Object.entries(described.fieldsRestore ?? {});
  if (!given.length) return undefined;
  const whole = restoring(described.restore);
  if (!described.single || (whole !== "replace" && whole !== "keep"))
    throw new Error(
      "Only a one-of-a-kind collection that's restored, or left as it is, can restore fields apart.",
    );
  return Object.fromEntries(
    given.map(([name, way]) => {
      const field = described.fields[name];
      if (!field) throw new Error(`There's no field called ${name} to restore apart.`);
      // A new server empties it, so it can't be one that's always there.
      if (way === "never" && (field.required || "default" in field))
        throw new Error(
          `${name} can't be left out on a new server: it's required or has a default.`,
        );
      return [name, restoring(way)];
    }),
  );
}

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
type FieldColumns<C extends Collection> = {
  -readonly [K in keyof C["fields"]]: ColumnFor<C["fields"][K]>;
};
export type ColumnsOf<C extends Collection> = (C extends
  | { key: readonly string[] }
  | { single: true }
  ? unknown
  : { id: Column<string, true> }) &
  FieldColumns<C>;
/** What a record of the collection holds. */
export type RecordOf<C extends Collection> = Row<ColumnsOf<C>>;
/** The table a collection is kept in: settings for one there's only one of. */
export type TableOf<C extends Collection> = C extends { single: true }
  ? Settings<FieldColumns<C>> & Table<FieldColumns<C>>
  : Table<ColumnsOf<C>>;

/** The table a collection is kept in: an `id` unless it has a `key`, then a column for each field. */
export function tableOf<C extends Collection>(described: C): TableOf<C> {
  const { key, partOf = {}, fieldsAbout = {}, about } = described;
  const restore = restoring(described.restore);
  const restoreFields = restoreFieldsOf(described);
  const fields = Object.entries(described.fields).map(([name, field]) => {
    let column = columnOf(name, field);
    if (key?.includes(name)) column = column.key();
    const owner = partOf[name];
    if (owner) column = column.partOf(owner);
    const purpose = fieldsAbout[name];
    return [name, purpose ? column.about(purpose) : column];
  });
  if (described.single)
    return settings({
      columns: Object.fromEntries(fields),
      about,
      restore,
      ...(restoreFields ? { restoreFields } : {}),
    }) as never;
  const columns = Object.fromEntries([...(key ? [] : [["id", text().key()]]), ...fields]);
  return siteTable({ columns, index: described.index ?? [] }, { about, restore }) as never;
}
