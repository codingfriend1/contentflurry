import { type Connection, Query, Saved } from "./query.ts";
import { type Own, Queue, type Waiting } from "./queue.ts";
import { createSql, type Settings, type Table } from "./table.ts";

type Tables = Readonly<Record<string, Table>>;
/**
 * Every table, ready to ask: `db.sessions.find({ … })`, settings: `db.mailSettings.get()`, and
 * waiting lists: `db.pluginJobs.take(now)`.
 */
export type Bound<T extends Tables> = {
  readonly [K in keyof T]: T[K] extends Settings<infer C>
    ? Saved<C>
    : T[K] extends Waiting<infer C>
      ? Queue<C & Own>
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
        : "retry" in described
          ? new Queue(db, name, described as never)
          : new Query(db, name, described.columns),
    ]),
  ) as Bound<T>;
}

export const schemaOf = (tables: Tables): string =>
  Object.entries(tables)
    .map(([name, described]) => createSql(name, described))
    .join("\n");
