import { schemaOf } from "../query/bind.ts";
import { tables } from "./tables.ts";

// The site's database. A new site starts with `schema`, which is what `tables.ts` says now. Sites that
// are already there get a change from `upgrades`: append there, and never edit one that shipped.

/** The oldest database that can be brought up to date: 0.6.0's. One with a lower number can't be opened. */
export const firstVersion = 75;

/** What changed since `firstVersion`, oldest first. Each makes the next version. */
export const upgrades: readonly string[] = [
  // 0.7.0: counting how often pages are read.
  `
CREATE TABLE view_settings (
  id INTEGER NOT NULL,
  since TEXT NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE views (
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  document_id TEXT,
  seconds INTEGER NOT NULL,
  depth INTEGER NOT NULL,
  read INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('direct', 'internal', 'search', 'social', 'ai', 'email', 'referral')),
  site TEXT NOT NULL,
  campaign TEXT NOT NULL,
  came_from TEXT NOT NULL,
  device TEXT NOT NULL CHECK (device IN ('phone', 'tablet', 'computer')),
  PRIMARY KEY (id)
);
CREATE INDEX views_by_day ON views (day);
CREATE INDEX views_by_document_id ON views (document_id);
CREATE TABLE views_left_out (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('robot', 'many')),
  count INTEGER NOT NULL,
  PRIMARY KEY (day, path, reason)
);
CREATE TABLE popularity (
  document_id TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  reads INTEGER NOT NULL DEFAULT 0,
  most_read INTEGER NOT NULL DEFAULT 0,
  most_liked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (document_id)
);`,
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
