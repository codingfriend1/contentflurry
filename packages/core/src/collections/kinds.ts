import { columnOf } from "@contentflurry/collections";
import {
  boolean,
  type Columns,
  type Connection,
  inSql,
  number,
  Query,
  type Records,
  recordsOf,
  text,
} from "@contentflurry/query";
import type { ContentType } from "@contentflurry/schema";
import { dateField } from "../data/broker/helpers.ts";

/**
 * Which items of a kind, and which version of each, its records hold: what's `live` on the site, the
 * `drafts` people work on, which is what's live where nobody changed it since, or what's in the
 * `trash`, as its latest draft.
 */
export type Stage = "live" | "drafts" | "trash";

/** What every item has besides its fields, which always comes back with one anyone may see. */
const itemColumns = {
  id: text().key(),
  locale: text(),
  status: text(),
  slug: text().optional(),
  audience: text(),
  forGroup: text().optional(),
  createdBy: text(),
  agentId: text().optional(),
  createdAt: text(),
  updatedAt: text(),
  versionId: text(),
  /** Whether some version of it is live. */
  published: boolean(),
  /** Whether it has changes on top of what's live, or is only a draft. */
  hasDraft: boolean(),
  /** Whether it's waiting to go live at a set time. */
  scheduled: boolean(),
  /**
   * Where it stands in the order the site gives all of the kind (D-197). What has no place yet comes
   * first among posts, so a new post leads until someone places it, and last in everything else, so
   * a new page joins the end.
   */
  place: number(),
  /** When it went live, or was made if it has no date: what lists go by after its place. */
  dated: text(),
  /** Who saved the version it holds, and when. */
  savedBy: text(),
  savedAt: text(),
  /** When it went in the trash. */
  deletedAt: text().optional(),
};
export const itemFields = Object.keys(itemColumns);

// A name a field can have, so it can be part of the SQL that reads it.
const fieldName = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

/**
 * A kind's records as columns: what every item has, then a column for each of its fields. A field
 * may be empty in an item made before it was added, so each can be.
 */
export function kindColumns(def: ContentType): Columns {
  const fields = Object.entries(def.fields).flatMap(([name, field]) => {
    if (Object.hasOwn(itemColumns, name)) return [];
    if (!fieldName.test(name)) throw new Error(`A field can't be called ${name}.`);
    return [[name, columnOf(name, { ...field, required: false, unique: false }).optional()]];
  });
  return { ...itemColumns, ...Object.fromEntries(fields) };
}

/** The name the records of a kind at a stage are read by, such as `live_posts`. */
export const viewOf = (type: string, stage: Stage): string =>
  `${stage}_${inSql(type).replace(/[^a-z0-9]/g, "_")}`;

/**
 * A view of a kind's items at a stage, with a column for each field read from its version. It's a
 * temporary view, made again when the kind's fields change, so nothing about it is kept on the disk.
 */
export function viewSql(type: string, def: ContentType, stage: Stage): string {
  const unplaced = type === "posts" ? -1 : 1e9;
  const dated =
    def.fields[dateField]?.kind === "datetime"
      ? `COALESCE(json_extract(v.data, '$.${dateField}'), d.created_at)`
      : "d.created_at";
  const version =
    stage === "live"
      ? "d.published_version_id"
      : "COALESCE(d.draft_version_id, d.published_version_id)";
  const fields = Object.keys(kindColumns(def))
    .filter((name) => !Object.hasOwn(itemColumns, name))
    .map((name) => `json_extract(v.data, '$.${name}') AS "${inSql(name)}"`);
  const called = viewOf(type, stage);
  return `DROP VIEW IF EXISTS temp.${called};
CREATE TEMP VIEW ${called} AS SELECT d.rowid AS rowid, d.id, d.locale, d.status, d.slug,
  d.audience, d.for_group, d.created_by, d.agent_id, d.created_at, d.updated_at,
  v.id AS version_id, d.published_version_id IS NOT NULL AS published,
  d.draft_version_id IS NOT NULL AS has_draft,
  d.id IN (SELECT document_id FROM schedules) AS scheduled,
  COALESCE(d.place, ${unplaced}) AS place, ${dated} AS dated,
  v.created_by AS saved_by, v.created_at AS saved_at, d.deleted_at${fields.map((f) => `,\n  ${f}`).join("")}
FROM documents d JOIN versions v ON v.id = ${version}
WHERE d.type = '${type.replaceAll("'", "''")}' AND d.deleted_at IS ${stage === "trash" ? "NOT NULL" : "NULL"};`;
}

/**
 * The records of every kind, by stage, read through views that are made the first time a kind is
 * asked and made again when its fields change. Only for reading: changes go through the broker.
 */
export class KindViews {
  private readonly made = new Map<string, string>();
  private readonly db: Connection & { exec(sql: string): void };

  constructor(db: Connection & { exec(sql: string): void }) {
    this.db = db;
  }

  records(type: string, def: ContentType, stage: Stage): Records<Record<string, unknown>> {
    const called = viewOf(type, stage);
    const fields = JSON.stringify(def.fields);
    // A view made in a change that was then undone is gone again, so it's looked for each time.
    const there = this.db
      .prepare("SELECT 1 FROM sqlite_temp_master WHERE type = 'view' AND name = ?")
      .get(called);
    if (this.made.get(called) !== fields || !there) {
      this.db.exec(viewSql(type, def, stage));
      this.made.set(called, fields);
    }
    const columns = kindColumns(def);
    const rows = recordsOf(new Query(this.db, called, columns));
    const refuse = () => {
      throw new Error(`Change ${type} through the broker, not its ${stage} view.`);
    };
    return { ...rows, create: refuse, update: refuse, remove: refuse };
  }
}
