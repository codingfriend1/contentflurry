import { schemaOf } from "@contentflurry/query";
import { aiHelperRoles } from "./ai-helper-roles.ts";
import { commentsAsItems } from "./comments-as-items.ts";
import type { Bare } from "./database.ts";
import { tables } from "./tables.ts";

// The site's database. A new site starts with `schema`, which is what `tables.ts` says now. Sites that
// are already there get a change from `upgrades`: append there, and never edit one that shipped.

/**
 * The oldest database that can be brought up to date: 0.31.0's. Only sites that are in use are brought
 * along (D-240), so an older one can't be opened.
 */
export const firstVersion = 103;

/** What changed since `firstVersion`, oldest first. Each makes the next version. */
export const upgrades: readonly (string | ((db: Bare) => void))[] = [
  // 0.32.0: people fields, such as a plan the site sets for someone. AI helpers keep what they could do.
  // Comments become items, kept like the rest of the content. AI apps can connect with OAuth.
  (db) => {
    db.exec("ALTER TABLE principals ADD COLUMN fields TEXT NOT NULL DEFAULT '{}';");
    db.exec(`CREATE TABLE IF NOT EXISTS oauth_clients (
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS connections (
  id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE,
  access_until TEXT NOT NULL,
  refresh_hash TEXT NOT NULL,
  old_refresh_hash TEXT,
  refresh_until TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS connections_by_person_id ON connections (person_id);
CREATE INDEX IF NOT EXISTS connections_by_refresh_hash ON connections (refresh_hash);
CREATE INDEX IF NOT EXISTS connections_by_old_refresh_hash ON connections (old_refresh_hash);`);
    aiHelperRoles(db);
    commentsAsItems(db);
  },
];

/** The version of a database that has everything. */
export const latestVersion: number = firstVersion + upgrades.length;

/**
 * The search index. Names are those of what a page links to, such as its categories. An empty index is
 * filled again when the site opens. search_words lists the words in it, for forgiving typos.
 */
const search = `
CREATE VIRTUAL TABLE search USING fts5(
  doc_id UNINDEXED, type UNINDEXED, locale UNINDEXED, title, body, names,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE search_words USING fts5vocab(search, row);
`;

export const schema: string = schemaOf(tables) + search;
