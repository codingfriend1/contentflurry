import { type FieldDef, fieldToZod, type TypeDef } from "@contentflurry/schema";
import type { Permission } from "../access/role.ts";
import type { Rule } from "../proofreading/rules.ts";
import type { Database } from "./database.ts";

/**
 * When someone changes a content type in the site's settings file, what's already saved still has
 * the old shape. Only the broker calls these (invariant 1). Nothing here throws content away:
 * what can be moved without losing anything is, and the rest stays and is reported.
 */

type Data = Record<string, unknown>;

/** Something saved that the type has no place for, or that doesn't fit its field any more. */
export interface Misfit {
  type: string;
  /** Null when the whole type is gone. */
  field: string | null;
  problem: "no type" | "no field" | "doesn't fit";
  /** How many items have it, live or as a draft. */
  items: number;
  /** One of them, to look at. */
  example: string;
}

const empty = (v: unknown) => v === undefined || v === null;

/** Plain text as formatted text: an empty line starts a new paragraph. */
const paragraphs = (text: string) => ({
  type: "doc",
  content: text
    .split(/\n\s*\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => ({ type: "paragraph", content: [{ type: "text", text: t }] })),
});

/** The value as the field wants it now, when that loses nothing. Otherwise as it was. */
export function converted(field: FieldDef, value: unknown): unknown {
  if (field.kind === "reference" || field.kind === "media" || field.kind === "choice") {
    if (field.many && typeof value === "string") return [value];
    if (!field.many && Array.isArray(value) && value.length < 2) return value[0] ?? null;
  }
  if (field.kind === "richText" && typeof value === "string") return paragraphs(value);
  if (field.kind === "text" && typeof value === "number") return String(value);
  // “007” and “1e3” say more than the number does.
  if (
    field.kind === "number" &&
    typeof value === "string" &&
    String(Number(value)) === value.trim()
  )
    return Number(value);
  return value;
}

/** `[old, new]` for each field that says what it was called before. */
export function renames(def: TypeDef): [string, string][] {
  return Object.entries(def.fields).flatMap(([name, { renamedFrom: old }]) =>
    old && old !== name && !Object.hasOwn(def.fields, old) ? [[old, name]] : [],
  );
}

/** The data in the type's shape of today, or null when it already is. */
export function fitted(def: TypeDef, data: Data): Data | null {
  const now = { ...data };
  for (const [old, name] of renames(def))
    if (!empty(now[old]) && empty(now[name])) {
      now[name] = now[old];
      delete now[old];
    }
  for (const [name, field] of Object.entries(def.fields))
    if (!empty(now[name])) now[name] = converted(field, now[name]);
  return JSON.stringify(now) === JSON.stringify(data) ? null : now;
}

/** Every version of a type that has to change, with what it becomes. */
export function outdated(db: Database, type: string, def: TypeDef) {
  const changes: { id: string; documentId: string; data: Data }[] = [];
  const rows = db
    .prepare(
      "SELECT v.id, v.document_id AS documentId, v.data FROM versions v JOIN documents d ON d.id = v.document_id WHERE d.type = ?",
    )
    .iterate(type) as Iterable<{ id: string; documentId: string; data: string }>;
  for (const row of rows) {
    const data = fitted(def, JSON.parse(row.data) as Data);
    if (data) changes.push({ id: row.id, documentId: row.documentId, data });
  }
  return changes;
}

/**
 * Rules and saved views name fields too. A role that could see `price` sees `cost` once that's what
 * it's called, and nothing else: a field nobody named stays hidden.
 */
export function renameInRules(db: Database, type: string, names: Map<string, string>): number {
  const to = (name: string) => names.get(name) ?? name;
  // `parent.excerpt` is a field of what another one points to: only the first part is this type's.
  const path = (name: string) =>
    [to(name.split(".")[0] ?? ""), ...name.split(".").slice(1)].join(".");
  type Condition = { field: string; than?: string };
  const conditions = (list: Condition[] = []) =>
    list.map((c) => ({ ...c, field: path(c.field), ...(c.than ? { than: to(c.than) } : {}) }));
  let changed = 0;
  const rewrite = (
    table: string,
    key: string,
    column: string,
    change: (text: string) => string,
  ) => {
    const rows = db.ask<{
      id: string;
      text: string;
    }>(`SELECT "${key}" AS id, "${column}" AS text FROM "${table}"`);
    for (const { id, text } of rows) {
      const next = change(text);
      if (next !== text)
        changed += Number(
          db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE "${key}" = ?`).run(next, id)
            .changes,
        );
    }
  };
  rewrite("roles", "id", "permissions", (text) =>
    JSON.stringify(
      (JSON.parse(text) as Permission[]).flatMap((p) => {
        if (!p.tables.includes(type)) return [p];
        // The other tables it's about keep the name.
        const others = p.tables.filter((table) => table !== type);
        const renamed = {
          ...p,
          tables: [type],
          ...(p.fields ? { fields: p.fields.map(to) } : {}),
          if:
            p.if === true
              ? p.if
              : Object.fromEntries(
                  Object.entries(p.if).map(([name, wanted]) => [to(name), wanted]),
                ),
        };
        if (JSON.stringify({ ...renamed, tables: p.tables }) === JSON.stringify(p)) return [p];
        return [...(others.length ? [{ ...p, tables: others }] : []), renamed];
      }),
    ),
  );
  rewrite("rules", "id", "rule", (text) => {
    const rule = JSON.parse(text) as Rule;
    return rule.type === type
      ? JSON.stringify({
          ...rule,
          when: conditions(rule.when),
          must: rule.must.flatMap((n): object[] => ("check" in n ? [n] : conditions([n]))),
        })
      : text;
  });
  for (const [old, name] of names)
    changed += Number(
      db
        .prepare(
          "UPDATE saved_views SET query = substr(replace('&' || query, ?, ?), 2) WHERE type = ?",
        )
        .run(`&in_${old}=`, `&in_${name}=`, type).changes,
    );
  return changed;
}

/**
 * A kind of content has another name, or is gone (`null`): roles, publishing rules, saved views and
 * what comments and emails are on for say so too. A role opens nothing new by it.
 */
export function renameType(db: Database, from: string, to: string | null): void {
  const listed = (types: readonly string[]) => [
    ...new Set(types.flatMap((type) => (type === from ? (to ?? []) : type))),
  ];
  for (const { id, permissions } of db.roles.all())
    if (permissions.some((p) => p.tables.includes(from)))
      db.roles.find({ id }).set({
        permissions: permissions
          .map((p) => ({ ...p, tables: listed(p.tables) }))
          .filter((p) => p.tables.length),
      });
  for (const { id, rule } of db.rules.all())
    if (rule.type === from) {
      if (to) db.rules.find({ id }).set({ rule: { ...rule, type: to } });
      else db.rules.find({ id }).remove();
    }
  if (to) db.savedViews.find({ type: from }).set({ type: to });
  else db.savedViews.find({ type: from }).remove();
  onFor(db, from, listed);
  if (to) importedAs(db, from, to);
}

/** What was on for one kind of content is on for where it moved. */
export function followType(db: Database, from: string, to: string): void {
  onFor(db, from, (types) => [...new Set([...types, to])]);
  importedAs(db, from, to);
}

/** Change which kinds comments and emails are on for, where this one is among them. */
function onFor(db: Database, type: string, change: (types: string[]) => string[]): void {
  const comments = db.commentSettings.get();
  if (comments?.types.includes(type))
    db.commentSettings.save({ ...comments, types: change(comments.types) });
  const emails = db.subscriberSettings.get();
  if (emails?.types.includes(type))
    db.subscriberSettings.save({ ...emails, types: change(emails.types) });
}

/** An import that runs again finds the choices it made into items under their new kind. */
function importedAs(db: Database, from: string, to: string): void {
  const [was, is] = [`chosen:${from}:`, `chosen:${to}:`];
  db.prepare(
    "UPDATE OR REPLACE imports SET external_id = ? || substr(external_id, ?) WHERE substr(external_id, 1, ?) = ?",
  ).run(is, was.length + 1, was.length, was);
}

/** What's live or a draft and has no place in the types of today. `known` are those the site has. */
export function misfits(
  db: Database,
  types: Record<string, TypeDef>,
  known: ReadonlySet<string>,
): Misfit[] {
  const found = new Map<string, Misfit>();
  const note = (
    type: string,
    field: string | null,
    problem: Misfit["problem"],
    example: string,
  ) => {
    const key = JSON.stringify([type, field, problem]);
    const before = found.get(key);
    if (before) before.items++;
    else found.set(key, { type, field, problem, items: 1, example });
  };
  const gone = db.documents
    .find({ deletedAt: { $exists: false } })
    .oldest("id")
    .all();
  for (const { id, type } of gone) if (!known.has(type)) note(type, null, "no type", id);
  for (const [type, def] of Object.entries(types)) {
    const checks = new Map(
      Object.entries(def.fields).map(([name, field]) => [
        name,
        fieldToZod({ ...field, required: false }),
      ]),
    );
    const rows = db
      .prepare(
        "SELECT d.id, v.data FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id) WHERE d.type = ? AND d.deleted_at IS NULL ORDER BY d.id",
      )
      .iterate(type) as Iterable<{ id: string; data: string }>;
    let item = "";
    let said = new Set<string>();
    for (const { id, data } of rows) {
      if (id !== item) said = new Set();
      item = id;
      for (const [name, value] of Object.entries(JSON.parse(data) as Data)) {
        if (empty(value) || said.has(name)) continue;
        const check = checks.get(name);
        if (check?.safeParse(value).success) continue;
        said.add(name);
        note(type, name, check ? "doesn't fit" : "no field", id);
      }
    }
  }
  return [...found.values()];
}
