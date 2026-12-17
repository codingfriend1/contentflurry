import { type Book, bookOf, numbered, plain } from "./books.ts";

/** From one verse to another, both included. No `to` verse means to the end of the chapter. */
export interface Span {
  chapter: number;
  verse: number;
  toChapter: number;
  toVerse: number | null;
}

export interface Reference {
  /** As it is in the text. */
  words: string;
  book: Book;
  spans: Span[];
}

const dash = "\\s?[-–—]\\s?";
const verse = "\\d{1,3}[a-c]?";
const verses = `${verse}(?:${dash}(?:\\d{1,3}:)?${verse})?(?![\\p{L}\\p{N}:]|[-–—]\\d)`;
// In "John 3:16, 1 John 4:8" and "John 3:16, 20 people", what's after the comma isn't a verse.
const more = `(?:,\\s?${verses}(?!\\s\\p{L}))*`;
const inChapters = `\\d{1,3}:${verses}${more}(?:;\\s?\\d{1,3}:${verses}${more})*`;
const book = `(?:([123]|I{1,3}|First|Second|Third)\\s?(${numbered})|(${plain}))\\.?`;
// A chapter alone says little, as in "Mark 5 boxes", but "Psalm 23" is always the psalm. A book of
// one chapter needs only the verse.
const reference = new RegExp(
  `(?<![\\p{L}\\p{N}])${book}\\s+(${inChapters}|${verses}${more})(?![\\p{L}\\p{N}])`,
  "giu",
);

function spansIn(where: string, book: Book): Span[] | null {
  const spans: Span[] = [];
  const oneChapter = book.chapters === 1;
  for (const part of where.split(";")) {
    const [, chapter, rest = ""] = /^\s*(?:(\d+):)?(.*)$/s.exec(part) ?? [];
    if (!chapter && !oneChapter) {
      const whole = /^\d+$/.test(rest) && book.code === "PSA" ? Number(rest) : 0;
      if (!whole) return null;
      spans.push({ chapter: whole, verse: 1, toChapter: whole, toVerse: null });
      continue;
    }
    for (const some of rest.split(",")) {
      const [, from, toChapter, to] =
        /(\d+)\D*?(?:[-–—]\s?(?:(\d+):)?(\d+))?[a-c]?\s*$/.exec(some) ?? [];
      const at = Number(chapter ?? 1);
      spans.push({
        chapter: at,
        verse: Number(from),
        toChapter: Number(toChapter ?? at),
        toVerse: Number(to ?? from),
      });
    }
  }
  const right = spans.every(
    (s) =>
      s.chapter >= 1 &&
      s.toChapter <= book.chapters &&
      // Two chapters are enough for a note, and all that has to be fetched for one.
      (s.toChapter === s.chapter + 1 ||
        (s.toChapter === s.chapter && (s.toVerse ?? 999) >= s.verse)),
  );
  return right ? spans : null;
}

/** Every reference in a text, such as `John 3:16`, `1 Cor. 13:4-7, 13` or `Psalm 23`. */
export function referencesIn(text: string): Reference[] {
  return [...text.matchAll(reference)].flatMap(([words, number, after, alone, where = ""]) => {
    const book = bookOf(number, after ?? alone ?? "");
    const spans = book && spansIn(where, book);
    return book && spans ? [{ words, book, spans }] : [];
  });
}
