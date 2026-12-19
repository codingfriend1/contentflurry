import { pluralOf, typeName, typeNames } from "../content/type-names.ts";
import type { Bare } from "./database.ts";

/** What the kinds of content every site has were called until 0.15.0 (D-215). */
const names: Record<string, string> = {
  page: "pages",
  post: "posts",
  category: "categories",
  tag: "tags",
  navigation: "menus",
};

/** Where a column holds the name of a kind of content, and nothing else. */
const columns = [
  ["documents", "type"],
  ["addresses", "type"],
  ["saved_views", "type"],
  ["type_called", "type"],
  ["custom_types", "type"],
  ["custom_fields", "type"],
  ["open_plugin_types", "type"],
  ["search", "type"],
] as const;

type Change = (value: unknown) => unknown;
/** Change these parts of an object, where it has them. */
const parts =
  (changes: Record<string, Change>): Change =>
  (value) =>
    Object.fromEntries(
      Object.entries(value as object).map(([key, part]) => [key, changes[key]?.(part) ?? part]),
    );
const each =
  (change: Change): Change =>
  (value) =>
    Array.isArray(value) ? value.map(change) : value;

/** Where it's somewhere in a column's JSON. */
function inside(names: Record<string, string>): [table: string, column: string, change: Change][] {
  const now: Change = (type) => (typeof type === "string" ? (names[type] ?? type) : type);
  // `content:read:post` and `event:content.published:post`, as a plugin was approved for them.
  const approval: Change = (asked) =>
    String(asked).replace(
      /^(content:\w+|check:\w+|event:content\.\w+):(\w+)$/,
      (_, what, type) => `${what}:${now(type)}`,
    );
  return [
    ["roles", "permissions", each(parts({ tables: each(now) }))],
    ["rules", "rule", parts({ type: now })],
    ["custom_fields", "field", parts({ to: now })],
    ["comment_settings", "types", each(now)],
    ["subscriber_settings", "types", each(now)],
    ["plugins", "approved", each(approval)],
    ["plugin_jobs", "data", (data) => (data ? parts({ type: now })(data) : data)],
  ];
}

/** Call every kind of content by the plural name code uses, everywhere a site keeps one. */
export function pluralNames(db: Bare): void {
  const all = { ...madeHere(db), ...names };
  // Those this site made go first, since one can have a name that's taken now.
  for (const [old, name] of Object.entries(all)) rename(db, old, name);
  for (const [table, column, change] of inside(all)) {
    const write = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
    const rows = db.prepare(`SELECT rowid AS id, ${column} AS text FROM ${table}`).all();
    for (const { id, text } of rows as { id: number; text: string | null }[]) {
      if (!text) continue;
      const next = JSON.stringify(change(JSON.parse(text)));
      if (next !== text) write.run(next, id);
    }
  }
}

function rename(db: Bare, old: string, name: string): void {
  for (const [table, column] of columns)
    db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(name, old);
  // Rules for a ready-made check have ids such as `ready:post:summary`.
  const ready = `ready:${old}:`;
  db.prepare("UPDATE rules SET id = ? || substr(id, ?) WHERE substr(id, 1, ?) = ?").run(
    `ready:${name}:`,
    ready.length + 1,
    ready.length,
    ready,
  );
  // Such as `publish post`, which someone chose to confirm with a passkey.
  db.prepare(
    "UPDATE sensitive_actions SET action = substr(action, 1, instr(action, ' ')) || ? WHERE substr(action, instr(action, ' ') + 1) = ?",
  ).run(name, old);
  // An import that runs again finds the choices it made into items. Other ids are the old site's own.
  const [was, is] = [`chosen:${old}:`, `chosen:${name}:`];
  db.prepare(
    "UPDATE imports SET external_id = ? || substr(external_id, ?) WHERE substr(external_id, 1, ?) = ?",
  ).run(is, was.length + 1, was.length, was);
}

/**
 * The kinds this site made, with what each is called from now on. They get words of their own, the ones
 * people saw until now, and their pages stay where they are.
 */
function madeHere(db: Bare): Record<string, string> {
  const made = db
    .prepare(
      "SELECT type, position, type IN (SELECT type FROM open_plugin_types) AS plugins FROM custom_types ORDER BY position",
    )
    .all() as { type: string; position: number; plugins: number }[];
  const taken = new Set([
    ...Object.values(names),
    ...made.map((m) => m.type),
    ...db
      .prepare("SELECT DISTINCT type FROM documents")
      .all()
      .map((d) => String(d.type)),
  ]);
  db.exec(`
DROP TABLE custom_types;
CREATE TABLE custom_types (
  type TEXT NOT NULL,
  one TEXT NOT NULL,
  many TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (type)
);`);
  const add = db.prepare("INSERT INTO custom_types VALUES (?, ?, ?, ?)");
  const stay = db.prepare("INSERT OR IGNORE INTO addresses (type, prefix) VALUES (?, ?)");
  const renamed: Record<string, string> = {};
  for (const { type, position, plugins } of made) {
    add.run(type, typeName(type), typeNames(type), position);
    // One that a plugin describes now goes by the plugin's name for it.
    if (plugins) continue;
    const plural = pluralOf(type);
    const name = Object.values(names).includes(type)
      ? `other_${type}`
      : type.endsWith("s") || taken.has(plural)
        ? type
        : plural;
    const prefix = plural.replaceAll("_", "-");
    if (name.replaceAll("_", "-") !== prefix) stay.run(type, prefix);
    if (name !== type) renamed[type] = name;
  }
  return renamed;
}
