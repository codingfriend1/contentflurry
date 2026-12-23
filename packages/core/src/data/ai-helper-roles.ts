import { randomUUID } from "node:crypto";
import { areas, type Permission, published } from "../access/role.ts";
import { builtInTypes } from "../content/built-in-types.ts";
import type { Bare } from "./database.ts";

/**
 * Until 0.32.0 an AI helper or a key never trashed, shared or switched the theme, whatever its roles said
 * (D-248). Now its roles decide. So each role one holds that opens those gets a copy without them, which
 * it holds instead, and nothing it can do changes. The starting role is called "AI helper" now.
 */
export function aiHelperRoles(db: Bare): void {
  db.prepare(
    "UPDATE roles SET name = 'AI helper', description = ? WHERE id = 'claude' AND name = 'Claude'",
  ).run("What an AI helper can do, within what the person it works for can do");
  const held = db
    .prepare(
      `SELECT h.holder, r.id, r.name, r.description, r.permissions FROM role_holders h
         JOIN roles r ON r.id = h.role JOIN principals p ON p.id = h.holder WHERE p.kind = 'agent'`,
    )
    .all() as {
    holder: string;
    id: string;
    name: string;
    description: string;
    permissions: string;
  }[];
  if (!held.length) return;
  const tables = everyTable(db);
  const copies = new Map<string, string | null>();
  const now = new Date().toISOString();
  for (const row of held) {
    if (!copies.has(row.id)) {
      const before = JSON.parse(row.permissions) as Permission[];
      const after = before.flatMap((p) => asBefore(p, tables));
      const id = JSON.stringify(after) === JSON.stringify(before) ? null : `role:${randomUUID()}`;
      if (id)
        db.prepare(
          "INSERT INTO roles (id, name, description, permissions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).run(
          id,
          `${row.name} (for AI helpers)`.slice(0, 60),
          row.description,
          JSON.stringify(after),
          now,
          now,
        );
      copies.set(row.id, id);
    }
    const copy = copies.get(row.id);
    if (!copy) continue;
    db.prepare("DELETE FROM role_holders WHERE holder = ? AND role = ?").run(row.holder, row.id);
    db.prepare("INSERT OR IGNORE INTO role_holders (holder, role) VALUES (?, ?)").run(
      row.holder,
      copy,
    );
  }
}

/** A permission as it worked for an AI helper before: no trashing, sharing or switching the theme. */
function asBefore(p: Permission, tables: readonly string[]): Permission[] {
  const can = (p.can as readonly string[]).filter((c) => c !== "delete" && c !== "share");
  if (!can.length) return [];
  const kept = { ...p, can } as Permission;
  const switches = can.includes("write") && p.fields?.includes(published);
  const reaches = p.tables.includes("all") || p.tables.includes("themes");
  if (!switches || !reaches) return [kept];
  const others = (p.tables.includes("all") ? tables : p.tables).filter(
    (t) => t !== "themes" && t !== "all",
  );
  // Seeing and suggesting a theme stay, without choosing which one the site uses.
  const fields = (p.fields ?? []).filter((f) => f !== published);
  const themes = (
    fields.length
      ? { ...kept, tables: ["themes"], fields }
      : { ...kept, tables: ["themes"], can: can.filter((c) => c !== "write"), fields: ["all"] }
  ) as Permission;
  return [
    ...(others.length ? [{ ...kept, tables: others } as Permission] : []),
    ...((themes.can as readonly string[]).length ? [themes] : []),
  ];
}

/** What "every table" meant on this site: its kinds of content and the parts of the site. */
function everyTable(db: Bare): string[] {
  const kinds = db
    .prepare("SELECT DISTINCT type FROM documents UNION SELECT type FROM custom_types")
    .all() as {
    type: string;
  }[];
  return [
    ...new Set([...kinds.map((k) => k.type), ...Object.keys(builtInTypes), ...Object.keys(areas)]),
  ];
}
