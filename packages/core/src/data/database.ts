import { DatabaseSync } from "node:sqlite";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { migrations } from "./migrations.ts";

// node:sqlite ships inside Node (and so inside the Claude desktop app): no native module to bundle (D-019).
// Only the data broker may import this file (invariant 1).
export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
  const current = Number(
    (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
  );
  if (current > migrations.length) {
    db.close();
    throw new ContentFlurryError("CF-UPD001", {});
  }
  for (let i = current; i < migrations.length; i++) {
    db.exec("BEGIN");
    try {
      db.exec(migrations[i] as string);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return db;
}

export type { DatabaseSync };
