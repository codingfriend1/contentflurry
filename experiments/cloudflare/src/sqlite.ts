// The broker's database, on a Durable Object's built-in SQLite. The broker was written for
// node:sqlite's synchronous API; a Durable Object's `sql.exec` is synchronous too, so this is a thin
// shim rather than a rewrite.
import { migrations } from "../../../packages/core/src/data/migrations.ts";

type Value = string | number | null | ArrayBuffer;
interface Cursor {
  toArray(): Record<string, Value>[];
  rowsWritten: number;
}
export interface SqlStorage {
  exec(query: string, ...bindings: unknown[]): Cursor;
}

const toSql = (v: unknown): unknown =>
  v === undefined
    ? null
    : typeof v === "boolean"
      ? v
        ? 1
        : 0
      : typeof v === "bigint"
        ? Number(v)
        : v;

export function durableDatabase(sql: SqlStorage, transaction: <T>(fn: () => T) => T) {
  const db = {
    exec(query: string) {
      // A Durable Object runs each request's synchronous code as one atomic write, and doesn't
      // accept BEGIN or COMMIT statements; the broker's own transactions go through `tx` below.
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(query)) return;
      sql.exec(query);
    },
    prepare(query: string) {
      return {
        get: (...params: unknown[]) => sql.exec(query, ...params.map(toSql)).toArray()[0],
        all: (...params: unknown[]) => sql.exec(query, ...params.map(toSql)).toArray(),
        run: (...params: unknown[]) => {
          const c = sql.exec(query, ...params.map(toSql));
          c.toArray();
          return { changes: c.rowsWritten, lastInsertRowid: 0 };
        },
      };
    },
    transaction,
  };
  // Migrations: a Durable Object can't set PRAGMA user_version, so the version lives in a table.
  sql.exec("CREATE TABLE IF NOT EXISTS cf_schema (version INTEGER NOT NULL)");
  const row = sql.exec("SELECT version FROM cf_schema").toArray()[0];
  const current = Number(row?.version ?? 0);
  if (!row) sql.exec("INSERT INTO cf_schema (version) VALUES (0)");
  for (let i = current; i < migrations.length; i++) {
    transaction(() => {
      for (const statement of splitStatements(migrations[i] as string)) sql.exec(statement);
      sql.exec("UPDATE cf_schema SET version = ?", i + 1);
    });
  }
  return db;
}

/** Migrations are written as one script; split it on semicolons outside strings and triggers. */
function splitStatements(script: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  let depth = 0; // BEGIN … END inside CREATE TRIGGER
  for (const line of script.split("\n")) {
    const trimmed = line.trim();
    if (!quote && /^--/.test(trimmed)) continue;
    for (const ch of line) {
      current += ch;
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      } else if (ch === ";" && depth === 0) {
        if (current.trim() !== ";") out.push(current.trim());
        current = "";
      }
    }
    current += "\n";
    if (!quote) {
      if (/\bBEGIN\s*$/i.test(trimmed) && /CREATE\s+TRIGGER/i.test(current)) depth++;
      if (/^END\s*;?$/i.test(trimmed) && depth > 0) {
        depth--;
        if (depth === 0) {
          out.push(current.trim());
          current = "";
        }
      }
    }
  }
  if (current.trim()) out.push(current.trim());
  return out.filter((s) => s && !/^PRAGMA\s/i.test(s));
}
