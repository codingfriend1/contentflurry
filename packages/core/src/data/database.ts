import { DatabaseSync } from "node:sqlite";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type Bound, bind } from "../query/bind.ts";
import { ask } from "../query/query.ts";
import { firstVersion, latestVersion, schema, upgrades } from "./schema.ts";
import { tables } from "./tables.ts";

/** The site's database: `db.sessions.find({ … })`, and `db.ask("SELECT …")` for several tables. */
export type Database = DatabaseSync & Bound<typeof tables> & { ask: ReturnType<typeof ask> };

// node:sqlite ships inside Node (and so inside the Claude desktop app): no native module to bundle (D-019).
// Only the data broker may import this file (invariant 1).
export function openDatabase(file: string): Database {
  // A host may run two copies of the site at once (LiteSpeed does), and scripts open it too: wait
  // for another writer to finish instead of failing with "database is locked" straight away.
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
  // 0 is a file that was just made.
  const versionNow = () =>
    (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  const refuse = (code: "CF-UPD001" | "CF-UPD004") => {
    db.close();
    throw new ContentFlurryError(code, {});
  };
  const found = versionNow();
  if (found > latestVersion) refuse("CF-UPD001");
  if (found && found < firstVersion) refuse("CF-UPD004");
  while (versionNow() < latestVersion) {
    db.exec("BEGIN IMMEDIATE");
    try {
      // Asked again with the lock held: another copy of the site may have just done this step.
      const version = versionNow();
      if (version < latestVersion) {
        db.exec(version ? (upgrades[version - firstVersion] as string) : schema);
        db.exec(`PRAGMA user_version = ${version ? version + 1 : latestVersion}`);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return Object.assign(db, bind(db, tables), { ask: ask(db) });
}
