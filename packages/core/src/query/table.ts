import {
  type Columns,
  type IndexOn,
  type Table as PlainTable,
  queue as plainQueue,
  settings as plainSettings,
  type Settings,
  type Waiting,
} from "@contentflurry/query";
import type { Purpose } from "../data/personal-data.ts";

export { boolean, inSql, json, number, oneOf, type Row, text, time } from "@contentflurry/query";

/**
 * What restoring a backup does with a table.
 * - `replace`: it comes back as it was in the backup. For content.
 * - `keep`: it stays as it is now, so nobody gets back access they lost. A new server gets it.
 * - `members`: like `keep`, except that a site that never had members gets them from the backup.
 * - `never`: it stays as it is now, and a new server starts without it. For sign-ins and waiting work.
 */
export type Restore = "replace" | "keep" | "members" | "never";

/** What the site needs to know about every table besides its columns. */
interface Kept {
  /** What it keeps about people, from the list on the Privacy page, or `nothing`. */
  about: Purpose;
  restore: Restore;
  /**
   * Fields of settings that a restore treats otherwise than the rest, in the same words as `restore`.
   */
  restoreFields?: Readonly<Record<string, Restore>>;
}

/** A table of the site's: a query library table that says what it keeps and how it's restored. */
export type Table<C extends Columns = Columns> = PlainTable<C> & Kept;

export const table = <C extends Columns>(
  described: Omit<PlainTable<C>, "index"> & { index?: readonly IndexOn<C>[] } & Kept,
): Table<C> => described as Table<C>;

/** A table described elsewhere, such as by a library, as a table of the site's. */
export const siteTable = <C extends Columns>(described: PlainTable<C>, kept: Kept): Table<C> => ({
  ...described,
  ...kept,
});

export const settings = <C extends Columns>(
  described: Omit<PlainTable<C>, "index" | "sql"> & Kept,
): Settings<C> & Kept => ({
  ...plainSettings(described),
  about: described.about,
  restore: described.restore,
  ...(described.restoreFields ? { restoreFields: described.restoreFields } : {}),
});

export const queue = <C extends Columns>(described: Omit<Waiting<C>, "sql"> & Kept) => ({
  ...plainQueue(described),
  about: described.about,
  restore: described.restore,
});
