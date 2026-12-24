import { columnOf } from "@contentflurry/collections";
import {
  boolean,
  type Columns,
  type Connection,
  inSql,
  Query,
  type Records,
  recordsOf,
  text,
} from "@contentflurry/query";
import type { ContentType } from "@contentflurry/schema";

/**
 * Which version of each item a kind's records hold: what's `live` on the site, or the `drafts` people
 * work on, which is what's live where nobody changed it since.
 */
export type Stage = "live" | "drafts";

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
};
export const itemFields = Object.keys(itemColumns);

// A name a field can have, so it can be part of the SQL that reads it.
const fieldName = /^[a-zA-Z][a-zA-Z0-9]{0,63}$/;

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
  v.id AS version_id, d.published_version_id IS NOT NULL AS published${fields.map((f) => `,\n  ${f}`).join("")}
FROM documents d JOIN versions v ON v.id = ${version}
WHERE d.type = '${type.replaceAll("'", "''")}' AND d.deleted_at IS NULL;`;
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
    if (this.made.get(called) !== fields) {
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
