import { blockHtml, htmlToText } from "./html-blocks.ts";

// Full-text search over published content, in SQLite's FTS5. Only the broker uses this.

/** Marks around matched words in a snippet; themes turn them into <mark>. Private-use characters, so content can't contain them by accident. */
export const matchStart = "";
export const matchEnd = "";

/** All the text in a field value: plain text, or the text nodes of rich text (ProseMirror JSON). */
export function textOf(value: unknown): string {
  if (typeof value === "string") return value.replaceAll(matchStart, "").replaceAll(matchEnd, "");
  if (Array.isArray(value)) return value.map(textOf).join(" ");
  if (value && typeof value === "object") {
    const node = value as {
      type?: unknown;
      text?: unknown;
      content?: unknown;
      attrs?: unknown;
    };
    if (node.type === "legacyHtml") return textOf(htmlToText(blockHtml(node)));
    return [typeof node.text === "string" ? textOf(node.text) : "", textOf(node.content)].join(" ");
  }
  return "";
}

/** The words someone typed, without punctuation. */
export const wordsOf = (input: string): string[] =>
  input
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 12);

/**
 * A visitor's words as an FTS5 query: every word must appear, the last one may be the start of a
 * word (search as you type). Quoting each word means FTS5 syntax in the input is just text.
 */
export function ftsQuery(input: string): string | null {
  const words = wordsOf(input);
  if (!words.length) return null;
  return words.map((w, i) => `"${w}"${i === words.length - 1 ? "*" : ""}`).join(" ");
}

/**
 * How many slips turn one word into the other: a letter added, missed, changed, or swapped with its
 * neighbor. Stops early and answers `max + 1` once it can't be `max` or fewer.
 */
export function slips(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        (last[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (last[j - 1] as number) + same,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, (before[j - 2] as number) + 1);
      row.push(best);
    }
    if (Math.min(...row) > max) return max + 1;
    before = last;
    last = row;
  }
  return last[b.length] as number;
}

/** How many slips to forgive. Short words are too alike to guess at. */
export const forgiven = (word: string): number => (word.length < 4 ? 0 : word.length < 8 ? 1 : 2);
