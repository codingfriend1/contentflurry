// Full-text search over published content, in SQLite's FTS5. Only the broker uses this.

/** Marks around matched words in a snippet; themes turn them into <mark>. Private-use characters, so content can't contain them by accident. */
export const matchStart = "";
export const matchEnd = "";

/** All the text in a field value: plain text, or the text nodes of rich text (ProseMirror JSON). */
export function textOf(value: unknown): string {
  if (typeof value === "string") return value.replaceAll(matchStart, "").replaceAll(matchEnd, "");
  if (Array.isArray(value)) return value.map(textOf).join(" ");
  if (value && typeof value === "object") {
    const node = value as { text?: unknown; content?: unknown };
    return [typeof node.text === "string" ? textOf(node.text) : "", textOf(node.content)].join(" ");
  }
  return "";
}

/**
 * A visitor's words as an FTS5 query: every word must appear, the last one may be the start of a
 * word (search as you type). Quoting each word means FTS5 syntax in the input is just text.
 */
export function ftsQuery(input: string): string | null {
  const words = input
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 12);
  if (!words.length) return null;
  return words.map((w, i) => `"${w}"${i === words.length - 1 ? "*" : ""}`).join(" ");
}
