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

/** Call the kinds of content every site has by their plural names, everywhere a site keeps one. */
export function pluralNames(db: Bare): void {
  // A site can have made a kind of its own with a name that's taken now. Only “menus” was free.
  const taken = db.prepare("SELECT 1 FROM custom_types WHERE type = 'menus'").get();
  const all = taken ? { menus: "other_menus", ...names } : names;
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
