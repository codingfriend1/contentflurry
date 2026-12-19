import { DatabaseSync } from "node:sqlite";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type Bound, bind } from "../query/bind.ts";
import { ask } from "../query/query.ts";
import { firstVersion, latestVersion, schema, upgrades } from "./schema.ts";
import { tables } from "./tables.ts";

/** A database as it's on the disk, for the steps that bring it up to date: today's tables may not be there. */
export type Bare = DatabaseSync;

/** The site's database: `db.sessions.find({ … })`, and `db.ask("SELECT …")` for several tables. */
export type Database = DatabaseSync & Bound<typeof tables> & { ask: ReturnType<typeof ask> };

// node:sqlite ships inside Node (and so inside the Claude desktop app): no native module to bundle (D-019).
// Only the data broker may import this file (invariant 1).
/**
 * Open a site's database, or make it. One from an older version is brought up to date first, all of it or
 * nothing. `beforeUpgrade` gets it as it was, to back it up; if that fails, nothing is changed.
 */
export function openDatabase(file: string, beforeUpgrade?: (db: Database) => void): Database {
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
  if (found < latestVersion) {
    // Another copy of the site may be doing this right now, with a backup that takes a while.
    db.exec("PRAGMA busy_timeout = 60000; BEGIN IMMEDIATE");
    try {
      // Asked again with the lock held, since that copy may have just finished.
      const version = versionNow();
      if (!version) db.exec(schema);
      else if (version < latestVersion) {
        if (beforeUpgrade) {
          // Read by a connection of its own: what's being changed here isn't in it.
          const before = new DatabaseSync(file, { readOnly: true });
          try {
            beforeUpgrade(bound(before));
          } finally {
            before.close();
          }
        }
        for (const step of upgrades.slice(version - firstVersion))
          if (typeof step === "string") db.exec(step);
          else step(db);
      }
      db.exec(`PRAGMA user_version = ${latestVersion}; COMMIT; PRAGMA busy_timeout = 5000`);
    } catch (err) {
      db.exec("ROLLBACK");
      db.close();
      throw err;
    }
  }
  return bound(db);
}

const bound = (db: DatabaseSync): Database => Object.assign(db, bind(db, tables), { ask: ask(db) });
