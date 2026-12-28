import { blockHtml, htmlToText } from "@contentflurry/text";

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

/** How many slips to forgive. Short words are too alike to guess at. */
export const forgiven = (word: string): number => (word.length < 4 ? 0 : word.length < 8 ? 1 : 2);
