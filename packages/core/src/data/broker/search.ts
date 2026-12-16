import {
  forgiven,
  ftsQuery,
  matchEnd,
  matchStart,
  slips,
  textOf,
  wordsOf,
} from "../../content/search.ts";
import type { Principal } from "../permissions.ts";
import { Reading } from "./reading.ts";
import type { Doc } from "./types.ts";

/** The search index, and the cache tags of everything a change shows on. */
export abstract class Search extends Reading {
  protected emit(type: string, id: string): void {
    this.liveMedia = null;
    this.tx(() => {
      const before = this.nameFound(id);
      this.index(id);
      if (this.nameFound(id) !== before) this.renameLinked(id);
    });
    // Routes and redirects may have changed too, so path lookups are tagged `routes`.
    this.emitTags([`doc:${id}`, `type:${type}`, "routes", "search"]);
  }

  /** Keep a document's search entry in step with its published version (none if it isn't live). */
  private index(id: string): void {
    this.db.prepare("DELETE FROM search WHERE doc_id = ?").run(id);
    const row = this.db
      .prepare(
        "SELECT type, locale FROM documents WHERE id = ? AND deleted_at IS NULL AND published_version_id IS NOT NULL",
      )
      .get(id) as { type: string; locale: string } | undefined;
    const def = row ? this.types[row.type] : undefined;
    if (!row || !def?.route) return;
    const doc = this.load(id, "published");
    const title = String(doc.data[def.title ?? "title"] ?? "");
    const body = Object.entries(def.fields)
      .filter(
        ([name, f]) =>
          (f.kind === "text" || f.kind === "richText") && name !== (def.title ?? "title"),
      )
      .map(([name]) => textOf(doc.data[name]))
      .join("\n");
    this.db
      .prepare(
        "INSERT INTO search (doc_id, type, locale, title, body, names) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(id, row.type, row.locale, textOf(title), body, this.namesLinked(id));
  }

  private nameFound(id: string): string | null {
    const row = this.db.prepare("SELECT title FROM search WHERE doc_id = ?").get(id) as
      | { title: string }
      | undefined;
    return row?.title ?? null;
  }

  /** Pages are found by the names of what they link to, so a new name reaches the pages that use it. */
  protected renameLinked(id: string): void {
    const pages = this.db
      .prepare(
        `SELECT s.rowid AS row, s.doc_id AS id FROM search s WHERE s.doc_id IN (
           SELECT d.id FROM refs r JOIN documents d ON d.published_version_id = r.from_version_id WHERE r.to_id = ?)`,
      )
      .all(id) as { row: number; id: string }[];
    const update = this.db.prepare("UPDATE search SET names = ? WHERE rowid = ?");
    for (const page of pages) update.run(this.namesLinked(page.id), page.row);
  }

  /** The names of what a live page links to, such as its categories. Only ones with a public page of their own. */
  private namesLinked(id: string): string {
    const linked = this.db
      .prepare(
        `SELECT DISTINCT t.id, t.type FROM documents d
         JOIN refs r ON r.from_version_id = d.published_version_id
         JOIN documents t ON t.id = r.to_id
         WHERE d.id = ? AND t.deleted_at IS NULL AND t.published_version_id IS NOT NULL
           AND (t.audience = 'everyone' OR d.audience = 'members')`,
      )
      .all(id) as { id: string; type: string }[];
    return linked
      .filter((t) => this.types[t.type]?.route && !this.privateTypes.has(t.type))
      .map((t) => textOf(this.load(t.id, "published").data[this.titleOf(t.type)]))
      .join("\n");
  }

  /**
   * The same words with likely typos put right, for when nothing matched. A word is changed only if
   * the site never uses it, to the closest one that it does use (the most common of those).
   */
  private corrected(words: readonly string[], openOnly: boolean): string[] {
    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.typed USING fts5(word, tokenize = 'porter unicode61 remove_diacritics 2');
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.typed_words USING fts5vocab(temp, typed, row);
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_places USING fts5vocab(main, search, instance);
    `);
    // The index holds stems ("walk" for "walking"), so the typed word is cut down the same way first.
    const stem = (word: string) => {
      this.db.exec("DELETE FROM temp.typed");
      this.db.prepare("INSERT INTO temp.typed (word) VALUES (?)").run(word);
      return (
        (this.db.prepare("SELECT term FROM temp.typed_words").get() as { term: string } | undefined)
          ?.term ?? word
      );
    };
    // A word that's only on pages for members counts as unknown to everyone else, or how a typo is
    // put right would tell them it's there.
    const onOpenPage = `EXISTS (SELECT 1 FROM temp.search_places s JOIN search x ON x.rowid = s.doc
      JOIN documents d ON d.id = x.doc_id WHERE s.term = w.term AND d.audience = 'everyone')`;
    const some =
      openOnly &&
      this.db.prepare("SELECT 1 FROM documents WHERE audience = 'members' LIMIT 1").get();
    const known = this.db.prepare(
      `SELECT 1 FROM search_words w WHERE w.term >= ?1 AND w.term < ?1 || char(1114111)${some ? ` AND ${onOpenPage}` : ""} LIMIT 1`,
    );
    const onOpen = this.db.prepare(
      `SELECT 1 FROM search_words w WHERE w.term = ? AND ${onOpenPage}`,
    );
    const typos = words.flatMap((word, at) => {
      const typed = stem(word);
      const max = forgiven(word);
      return max && !known.get(typed) ? [{ at, typed, max, term: word, far: max + 1, doc: 0 }] : [];
    });
    if (!typos.length) return [...words];
    // One pass over the site's words, however many were mistyped: anyone can ask for this.
    for (const { term, doc } of this.db
      .prepare("SELECT term, doc FROM search_words")
      .iterate() as Iterable<{ term: string; doc: number }>)
      for (const t of typos) {
        if (Math.abs(term.length - t.typed.length) > t.max) continue;
        const far = slips(t.typed, term, t.max);
        if (
          far <= t.max &&
          (far < t.far || (far === t.far && doc > t.doc)) &&
          (!some || onOpen.get(term))
        )
          Object.assign(t, { term, far, doc });
      }
    const put = new Map(typos.map((t) => [t.at, t.term]));
    return words.map((word, at) => put.get(at) ?? word);
  }

  /** Index everything published. Runs when the index is empty, e.g. after the upgrade that adds it. */
  protected indexAll(): void {
    const ids = this.db
      .prepare(
        "SELECT id FROM documents WHERE deleted_at IS NULL AND published_version_id IS NOT NULL",
      )
      .all() as { id: string }[];
    this.tx(() => {
      for (const { id } of ids) this.index(id);
    });
  }

  /**
   * Search published pages that have an address, best matches first. Each result has a short
   * snippet with matches between `matchStart` and `matchEnd`. Types the principal can't read, and
   * private types for agents, are left out rather than refused.
   *
   * When no page has every word, typos are forgiven, then pages with only some of the words count.
   * Those results are marked `close`, so whoever shows them can say so.
   */
  search(
    p: Principal,
    input: string,
    options: { types?: string[]; limit?: number; locale?: string } = {},
  ): { doc: Doc; snippet: string; close: boolean }[] {
    const match = ftsQuery(input);
    if (!match) return [];
    const types = (options.types ?? Object.keys(this.types)).filter(
      (t) => this.types[t]?.route && this.holds(p, `content:read:${t}`) && this.agentMaySee(p, t),
    );
    if (!types.length) return [];
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 200);
    const open = types.filter((t) => !this.seesMembersOnly(p, t));
    // Types where they only see what's open to everyone.
    const closed = open.length
      ? ` AND NOT (type IN (${open.map(() => "?").join(",")}) AND doc_id IN (SELECT id FROM documents WHERE audience = 'members'))`
      : "";
    const find = (query: string, words: readonly string[], close: boolean) => {
      const rows = this.db
        .prepare(
          `SELECT doc_id, snippet(search, -1, ?, ?, '…', 24) AS snippet FROM search
         WHERE search MATCH ? AND locale = ? AND type IN (${types.map(() => "?").join(",")})${closed}
         ORDER BY bm25(search, 0.0, 0.0, 0.0, 10.0, 1.0, 3.0) LIMIT ${limit}`,
        )
        .all(
          matchStart,
          matchEnd,
          query,
          options.locale ?? this.defaultLocale,
          ...types,
          ...open,
        ) as {
        doc_id: string;
        snippet: string;
      }[];
      return rows.flatMap((r) => {
        const doc = this.load(r.doc_id, "published");
        if (this.fieldsOf(p, this.row(r.doc_id)).read === "all")
          return [{ doc, snippet: r.snippet.trim(), close }];
        // The match could be in a field they can't see, so only a match in the title counts.
        const title = String(doc.data[this.titleOf(doc.type)] ?? "").toLowerCase();
        return words.every((word) => title.includes(word.toLowerCase()))
          ? [{ doc: this.view(p, doc), snippet: "", close }]
          : [];
      });
    };
    const typed = wordsOf(input);
    const exact = find(match, typed, false);
    if (exact.length) return exact;
    const words = this.corrected(typed, open.length > 0);
    const all = find(ftsQuery(words.join(" ")) ?? match, words, true);
    if (all.length || words.length === 1) return all;
    // Little words are on every page, so they only count when there's nothing longer.
    const longer = words.filter((w) => w.length > 3);
    const some = longer.length ? longer : words;
    return find(some.map((w) => `"${w}"`).join(" OR "), words, true);
  }
}
