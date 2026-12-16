import { schemaOf } from "../query/query.ts";
import { tables } from "./tables.ts";

// The site's database. A new site starts with `schema`. A change to it once people use a release that
// has it goes in `upgrades`, so their sites get it too: append there, and never edit one that shipped.

/**
 * A database with a lower number was made before this schema, and can't be opened. Until people use a
 * release that has it, changing the schema means raising this; a test says when it was forgotten.
 */
export const firstVersion = 61;

/** Statements that bring an existing site up to date, oldest first. A new site runs them too. */
export const upgrades: readonly string[] = [];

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
