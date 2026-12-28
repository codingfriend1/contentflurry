import type { ContentType } from "@contentflurry/schema";
import { blockHtml, htmlToText } from "@contentflurry/text";

// What a theme's list needs from an item's text without carrying the text itself into the sandbox,
// where 200 posts' bodies take a second to read (D-202).

/** Worked out from an item's rich text, for `find({ fields: { words: true } })` and the like. */
export interface TextFacts {
  /** How many words its rich text has, for a reading time. */
  words: number;
  /** Its first words as plain text, about 300 characters, for when it has no excerpt. */
  summary: string;
  /** The addresses its embeds show, such as videos, in order. */
  embeds: string[];
}

/** The names a query's `fields` can ask for, which aren't fields of the item. */
export const textFacts = ["words", "summary", "embeds"] as const;

const summaryLength = 300;

interface Node {
  type?: unknown;
  text?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
}

/** The facts about the text of every rich text field of an item, in the order the type lists them. */
export function factsOf(def: ContentType | undefined, data: Record<string, unknown>): TextFacts {
  const parts: string[] = [];
  const embeds: string[] = [];
  const walk = (n: Node) => {
    if (typeof n.text === "string") parts.push(n.text);
    if (n.type === "legacyHtml") parts.push(` ${htmlToText(blockHtml(n))} `);
    if (n.type === "embed" && typeof n.attrs?.url === "string") embeds.push(n.attrs.url);
    if (!Array.isArray(n.content)) return;
    for (const c of n.content) if (c && typeof c === "object") walk(c);
    // A block ends a word. Text nodes, split by bold or a link inside a word, don't.
    parts.push(" ");
  };
  for (const [name, field] of Object.entries(def?.fields ?? {})) {
    const value = data[name];
    if (field.kind === "richText" && value && typeof value === "object") walk(value as Node);
  }
  const text = parts.join("").replace(/\s+/g, " ").trim();
  const summary =
    text.length > summaryLength ? `${text.slice(0, summaryLength).replace(/\s+\S*$/, "")}…` : text;
  return { words: text ? text.split(" ").length : 0, summary, embeds };
}
