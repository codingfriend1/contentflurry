import { openTable } from "@contentflurry/collections";
import type { Records, Tables } from "@contentflurry/query";
import type { ContentType } from "@contentflurry/schema";
import { uuidv7 } from "./broker/helpers.ts";
import type { Data } from "./broker/types.ts";
import type { Database } from "./database.ts";
import { purgeDocuments } from "./erase.ts";
import { always, type ItemRow } from "./plain-kinds.ts";

type Row = Record<string, unknown>;

/** What moving items needs from `PlainKinds`. */
interface Kept {
  db: Database;
  tables: Tables;
  /** The kinds kept in tables of their own, and every kind the site knows. */
  plainTypes(): readonly string[];
  knownTypes(): readonly string[];
  typeDef(type: string): ContentType;
  has(type: string): boolean;
  rows(type: string): Records<Row>;
  columnsOf(type: string, data: Data): Row;
  fieldsIn(type: string, row: Row): Data;
}

/**
 * Keep each kind's items where its kind is kept now: one that's never published in its own table,
 * and any other as documents, with versions. An item that moves to a table keeps what it says now,
 * without its earlier versions, and stays in the trash if it was there (D-255). Each move is all or
 * nothing.
 */
export function keepWhereTheyBelong(kept: Kept): void {
  const { db, tables } = kept;
  for (const type of kept.plainTypes()) {
    // A kind whose fields can't be columns is told when the site starts, not when it's first used.
    openTable(type, kept.typeDef(type).fields, always);
    const docs = db.documents.find({ type }).all();
    if (!docs.length) continue;
    allOrNothing(db, () => {
      const rows = kept.rows(type);
      for (const doc of docs) {
        const version = doc.draftVersionId ?? doc.publishedVersionId;
        if (!version) continue;
        const data = db.versions.find({ id: version }).first()?.data ?? {};
        rows.create({
          ...kept.columnsOf(type, data),
          id: doc.id,
          locale: doc.locale,
          createdBy: doc.createdBy,
          agentId: doc.agentId ?? null,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
          deletedAt: doc.deletedAt ?? null,
        });
      }
      purgeDocuments(
        db,
        docs.map((d) => d.id),
      );
    });
  }
  // A kind that's published now, such as one the owner let a plugin give pages, has its items back.
  const known = kept.knownTypes();
  for (const type of tables.find()) {
    if (!known.includes(type) || kept.has(type)) continue;
    allOrNothing(db, () => {
      for (const row of kept.rows(type).find()) {
        const versionId = uuidv7();
        const { id, slug } = row;
        const at = String(row.updatedAt);
        const { createdBy, agentId, locale, createdAt, deletedAt } = row as unknown as ItemRow;
        db.documents.add({
          id: String(id),
          type,
          locale,
          status: "draft",
          slug: typeof slug === "string" ? slug : null,
          draftVersionId: versionId,
          createdBy,
          agentId,
          createdAt,
          updatedAt: at,
          deletedAt,
        });
        db.versions.add({
          id: versionId,
          documentId: String(id),
          data: kept.fieldsIn(type, row),
          createdBy,
          createdAt: at,
        });
      }
      tables.drop(type);
    });
  }
}

/** Do it all, or nothing, inside a change that's already being made or on its own. */
function allOrNothing(db: Database, run: () => void): void {
  db.exec("SAVEPOINT plain_kinds");
  try {
    run();
    db.exec("RELEASE plain_kinds");
  } catch (err) {
    db.exec("ROLLBACK TO plain_kinds; RELEASE plain_kinds");
    throw err;
  }
}
