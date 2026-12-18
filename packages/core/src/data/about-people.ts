import type { TypeDef } from "@contentflurry/schema";
import type { Database } from "./database.ts";
import { purgeDocuments } from "./erase.ts";

/**
 * Items that are about one person, such as orders (D-211). Their type says which field has the
 * person's email address, and how long they're kept. They're in that person's export, go when that
 * person is erased, and go by themselves once they haven't changed for that long.
 */
export interface KeptAbout {
  type: string;
  id: string;
  createdAt: string;
  data: Record<string, unknown>;
}

type Types = Readonly<Record<string, TypeDef>>;
const aboutSomeone = (types: Types) =>
  Object.entries(types).flatMap(([type, def]) =>
    def.personal ? [[type, def.personal] as const] : [],
  );

/** The items about whoever has this address, newest version of each. */
export function keptAbout(db: Database, types: Types, email: string): KeptAbout[] {
  const address = email.trim().toLowerCase();
  return aboutSomeone(types).flatMap(([type, { email: field }]) =>
    (
      db.ask(
        `SELECT d.id, d.created_at AS createdAt, v.data FROM documents d
         JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND EXISTS (SELECT 1 FROM versions o WHERE o.document_id = d.id
           AND lower(trim(json_extract(o.data, ?))) = ?)
         ORDER BY d.created_at`,
        type,
        `$.${field}`,
        address,
      ) as { id: string; createdAt: string; data: string }[]
    ).map((row) => ({
      type,
      id: row.id,
      createdAt: row.createdAt,
      data: JSON.parse(row.data) as Record<string, unknown>,
    })),
  );
}

/** Remove everything about whoever has this address, every version. Returns how many items went. */
export function forgetAbout(db: Database, types: Types, email: string): number {
  const ids = keptAbout(db, types, email).map((k) => k.id);
  purgeDocuments(db, ids);
  return ids.length;
}

/** Items that haven't changed for as long as their type keeps them. */
export function overdueAbout(
  db: Database,
  types: Types,
  now: string,
): { id: string; type: string }[] {
  return aboutSomeone(types).flatMap(([type, { days }]) =>
    db.documents
      .find({
        type,
        updatedAt: { $lt: new Date(Date.parse(now) - days * 86_400_000).toISOString() },
      })
      .all()
      .map((d) => ({ id: d.id, type })),
  );
}
