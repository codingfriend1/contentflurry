import { slips } from "@contentflurry/errors";
import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import type { Fields, Operation } from "../access/role.ts";
import { forgiven, ftsQuery, matchEnd, matchStart, textOf, wordsOf } from "../content/search.ts";
import type { Doc, DocRow } from "./broker/types.ts";
import type { BrokerHost } from "./members.ts";

/** What search needs from the broker: who may read what, and the pages as they're published. */
interface SearchHost extends BrokerHost {
  types: Readonly<Record<string, ContentType>>;
  defaultLocale: string;
  /** Whether a type is collected through a plugin's form, which has no page of its own. */
  collected(type: string): boolean;
  load(id: string, which: "head" | "published"): Doc;
  row(id: string): DocRow;
  titleOf(type: string): string;
  holds(p: Principal, op: Operation, on: string): boolean;
  /** The live items of these types that `p` may open, as their own collections say. */
  openIds(p: Principal, types: readonly string[], locale: string): string[];
  readable(p: Principal, item: DocRow, live: boolean): Fields;
  opensAPage(read: Fields, type: string): boolean;
  view(p: Principal, doc: Doc): Doc;
  sensitiveIn(type: string): string[];
}

/** Full-text search of published pages, and keeping its index in step with them. */
export class SearchIndex {
  private readonly host: SearchHost;

  constructor(host: SearchHost) {
    this.host = host;
  }

  /** Keep a document's search entry in step with its published version (none if it isn't live). */
  index(id: string): void {
    this.host.db.prepare("DELETE FROM search WHERE doc_id = ?").run(id);
    const row = this.host.db.documents
      .find({ id, deletedAt: { $exists: false }, publishedVersionId: { $exists: true } })
      .first();
    const def = row ? this.host.types[row.type] : undefined;
    if (!row || !def?.route) return;
    const doc = this.host.load(id, "published");
    const title = String(doc.data[def.titleField ?? "title"] ?? "");
    const body = Object.entries(def.fields)
      .filter(
        ([name, f]) =>
          (f.kind === "text" || f.kind === "richText") &&
          name !== (def.titleField ?? "title") &&
          // Words from outside aren't searched, so nobody finds an item by what they can't read.
          !f.sensitive &&
          !f.explicit,
      )
      .map(([name]) => textOf(doc.data[name]))
      .join("\n");
    this.host.db
      .prepare(
        "INSERT INTO search (doc_id, type, locale, title, body, names) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(id, row.type, row.locale, textOf(title), body, this.namesLinked(id));
  }

  /** The title a page is found by now, or null when it isn't in the index. */
  nameFound(id: string): string | null {
    const [row] = this.host.db.ask<{ title: string }>(
      "SELECT title FROM search WHERE doc_id = ?",
      id,
    );
    return row?.title ?? null;
  }

  /** Pages are found by the names of what they link to, so a new name reaches the pages that use it. */
  renameLinked(id: string): void {
    const pages = this.host.db.ask<{ row: number; id: string }>(
      `SELECT s.rowid AS row, s.doc_id AS id FROM search s WHERE s.doc_id IN (
           SELECT d.id FROM refs r JOIN documents d ON d.published_version_id = r.from_version_id WHERE r.to_id = ?)`,
      id,
    );
    const update = this.host.db.prepare("UPDATE search SET names = ? WHERE rowid = ?");
    for (const page of pages) update.run(this.namesLinked(page.id), page.row);
  }

  /**
   * The names of what a live page links to, such as its categories. Only ones with a public page
   * of their own, and never through a sensitive field, which would tell what's chosen in it.
   */
  private namesLinked(id: string): string {
    const linked = this.host.db.ask<{ id: string; type: string; from: string; field: string }>(
      `SELECT t.id, t.type, d.type AS "from", r.field_path AS field FROM documents d
         JOIN refs r ON r.from_version_id = d.published_version_id
         JOIN documents t ON t.id = r.to_id
         WHERE d.id = ? AND t.deleted_at IS NULL AND t.published_version_id IS NOT NULL
           AND (t.audience = 'everyone' OR d.audience IN (t.audience, 'team'))`,
      id,
    );
    const shown = linked.filter(
      (t) =>
        this.host.types[t.type]?.route &&
        !this.host.collected(t.type) &&
        !this.host.sensitiveIn(t.from).includes(t.field),
    );
    return [...new Map(shown.map((t) => [t.id, t.type]))]
      .map(([to, type]) => textOf(this.host.load(to, "published").data[this.host.titleOf(type)]))
      .join("\n");
  }

  /**
   * The same words with likely typos put right, for when nothing matched. A word is changed only if
   * the site never uses it, to the closest one that it does use (the most common of those).
   */
  private corrected(
    words: readonly string[],
    /** The pages they may open, as a JSON list of ids. */
    open: string,
  ): string[] {
    this.host.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.typed USING fts5(word, tokenize = 'porter unicode61 remove_diacritics 2');
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.typed_words USING fts5vocab(temp, typed, row);
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_places USING fts5vocab(main, search, instance);
    `);
    // The index holds stems ("walk" for "walking"), so the typed word is cut down the same way first.
    const stem = (word: string) => {
      this.host.db.exec("DELETE FROM temp.typed");
      this.host.db.prepare("INSERT INTO temp.typed (word) VALUES (?)").run(word);
      return (
        this.host.db.ask<{ term: string }>("SELECT term FROM temp.typed_words")[0]?.term ?? word
      );
    };
    // A word that's only on pages they can't open counts as unknown, or how a typo is put right would
    // tell them it's there.
    const onOpenPage = `EXISTS (SELECT 1 FROM temp.search_places s JOIN search x ON x.rowid = s.doc
      WHERE s.term = w.term AND x.doc_id IN (SELECT value FROM json_each(?)))`;
    const known = this.host.db.prepare(
      `SELECT 1 FROM search_words w WHERE w.term >= ? AND w.term < ? || char(1114111) AND ${onOpenPage} LIMIT 1`,
    );
    const onOpen = this.host.db.prepare(
      `SELECT 1 FROM search_words w WHERE w.term = ? AND ${onOpenPage}`,
    );
    const typos = words.flatMap((word, at) => {
      const typed = stem(word);
      const max = forgiven(word);
      return max && !known.get(typed, typed, open)
        ? [{ at, typed, max, term: word, far: max + 1, doc: 0 }]
        : [];
    });
    if (!typos.length) return [...words];
    // One pass over the site's words, however many were mistyped: anyone can ask for this.
    for (const { term, doc } of this.host.db
      .prepare("SELECT term, doc FROM search_words")
      .iterate() as Iterable<{ term: string; doc: number }>)
      for (const t of typos) {
        if (Math.abs(term.length - t.typed.length) > t.max) continue;
        const far = slips(t.typed, term, t.max);
        if (
          far <= t.max &&
          (far < t.far || (far === t.far && doc > t.doc)) &&
          onOpen.get(term, open)
        )
          Object.assign(t, { term, far, doc });
      }
    const put = new Map(typos.map((t) => [t.at, t.term]));
    return words.map((word, at) => put.get(at) ?? word);
  }

  /** Index everything published, or only these types. Runs when the index is empty, e.g. after the upgrade that adds it. */
  indexAll(types = Object.keys(this.host.types)): void {
    const ids = this.host.db.documents
      .find({
        type: { $in: types },
        deletedAt: { $exists: false },
        publishedVersionId: { $exists: true },
      })
      .all();
    const run = () => {
      for (const { id } of ids) this.index(id);
    };
    if (this.host.db.isTransaction) run();
    else if (ids.length) this.host.tx(run);
  }

  /**
   * Search published pages that have an address, best matches first. Each result has a short
   * snippet with matches between `matchStart` and `matchEnd`. Types the principal can't read
   * are left out rather than refused.
   *
   * When no page has every word, typos are forgiven, then pages with only some of the words count.
   * Those results are marked `close`, so whoever shows them can say so.
   */
  find(
    p: Principal,
    input: string,
    options: { types?: string[]; limit?: number; locale?: string } = {},
  ): { doc: Doc; snippet: string; close: boolean }[] {
    const match = ftsQuery(input);
    if (!match) return [];
    const types = (options.types ?? Object.keys(this.host.types)).filter(
      (t) => this.host.types[t]?.route && this.host.holds(p, "read", t),
    );
    if (!types.length) return [];
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 200);
    const locale = options.locale ?? this.host.defaultLocale;
    // Only the pages they may open are searched.
    const open = JSON.stringify(this.host.openIds(p, types, locale));
    const find = (query: string, words: readonly string[], close: boolean) => {
      const rows = this.host.db.ask<{
        docId: string;
        snippet: string;
      }>(
        `SELECT doc_id, snippet(search, -1, ?, ?, '…', 24) AS snippet FROM search
         WHERE search MATCH ? AND locale = ? AND type IN (${types.map(() => "?").join(",")})
           AND doc_id IN (SELECT value FROM json_each(?))
         ORDER BY bm25(search, 0.0, 0.0, 0.0, 10.0, 1.0, 3.0) LIMIT ${limit}`,
        matchStart,
        matchEnd,
        query,
        locale,
        ...types,
        open,
      );
      return rows.flatMap((r) => {
        const doc = this.host.load(r.docId, "published");
        const read = this.host.readable(p, this.host.row(r.docId), true);
        if (this.host.opensAPage(read, doc.type))
          return [{ doc: this.host.view(p, doc), snippet: r.snippet.trim(), close }];
        // The match could be in a field they can't see, so only a match in the title counts.
        const title = String(doc.data[this.host.titleOf(doc.type)] ?? "").toLowerCase();
        return words.every((word) => title.includes(word.toLowerCase()))
          ? [{ doc: this.host.view(p, doc), snippet: "", close }]
          : [];
      });
    };
    const typed = wordsOf(input);
    const exact = find(match, typed, false);
    if (exact.length) return exact;
    const words = this.corrected(typed, open);
    const all = find(ftsQuery(words.join(" ")) ?? match, words, true);
    if (all.length || words.length === 1) return all;
    // Little words are on every page, so they only count when there's nothing longer.
    const longer = words.filter((w) => w.length > 3);
    const some = longer.length ? longer : words;
    return find(some.map((w) => `"${w}"`).join(" OR "), words, true);
  }
}
