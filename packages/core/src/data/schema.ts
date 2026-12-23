import { schemaOf } from "@contentflurry/query";
import type { Bare } from "./database.ts";
import { tables } from "./tables.ts";

// The site's database. A new site starts with `schema`, which is what `tables.ts` says now. Sites that
// are already there get a change from `upgrades`: append there, and never edit one that shipped.

/**
 * The oldest database that can be brought up to date: 0.32.0's. Only sites that are in use are brought
 * along (D-240), so an older one can't be opened.
 */
export const firstVersion = 104;

/** What changed since `firstVersion`, oldest first. Each makes the next version. */
export const upgrades: readonly (string | ((db: Bare) => void))[] = [
  // 0.33.0: the table comments were in before they were items, which were copied from it in 0.32.0.
  "DROP TABLE comments;",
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
