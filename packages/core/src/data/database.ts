import { DatabaseSync } from "node:sqlite";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type Bound, bind } from "../query/bind.ts";
import { ask } from "../query/query.ts";
import { firstVersion, schema, upgrades } from "./schema.ts";
import { tables } from "./tables.ts";

/** The site's database: `db.sessions.find({ … })`, and `db.ask("SELECT …")` for several tables. */
export type Database = DatabaseSync & Bound<typeof tables> & { ask: ReturnType<typeof ask> };

// node:sqlite ships inside Node (and so inside the Claude desktop app): no native module to bundle (D-019).
// Only the data broker may import this file (invariant 1).
export function openDatabase(file: string): Database {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
  // 0 is a file that was just made.
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };
  const refuse = (code: "CF-UPD001" | "CF-UPD004") => {
    db.close();
    throw new ContentFlurryError(code, {});
  };
  if (version > firstVersion + upgrades.length) refuse("CF-UPD001");
  if (version && version < firstVersion) refuse("CF-UPD004");
  const steps = version ? upgrades.slice(version - firstVersion) : [schema, ...upgrades];
  for (const [i, sql] of steps.entries()) {
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${(version ? version + 1 : firstVersion) + i}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return Object.assign(db, bind(db, tables), { ask: ask(db) });
}
