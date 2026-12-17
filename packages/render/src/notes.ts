/**
 * Words in the text that open a note, such as a verse or what a word means (D-179). A plugin says
 * which words and what their note says. Core marks them in the page's own text before the theme gets
 * it, and `RichText` draws them. Nothing of it is saved.
 */
export interface Note {
  /** The words, the way they are in the text. */
  find: string;
  text: string;
  title?: string | undefined;
  link?: { href: string; text: string } | undefined;
}

/** Looks for notes in the text of one page. `tags` is what they depend on. */
export type NoteFinder = (
  page: { id: string; type: string },
  texts: string[],
  /** It's a preview, so the text isn't published. */
  draft: boolean,
) => Promise<{ notes: Note[]; tags: string[] }>;

interface TextNode {
  type: string;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: TextNode[];
}

// Words that already do something, or that aren't there to be read as a sentence.
const without = new Set(["heading", "codeBlock", "button", "embed"]);
const isPlain = (node: TextNode) =>
  !node.marks?.some((m) => m.type === "link" || m.type === "code");
const isText = (value: unknown): value is TextNode =>
  typeof value === "object" && value !== null && (value as TextNode).type === "doc";

/** Every piece of text in an item that could have a note, each once. */
export function textsOf(data: Record<string, unknown>): string[] {
  const texts = new Set<string>();
  const walk = (node: TextNode) => {
    if (without.has(node.type)) return;
    if (node.text && isPlain(node)) texts.add(node.text);
    node.content?.forEach(walk);
  };
  Object.values(data).filter(isText).forEach(walk);
  return [...texts];
}

const letter = /[\p{L}\p{N}]/u;

/** The same item, with the words that have a note marked in its text. */
export function withNotes(
  data: Record<string, unknown>,
  notes: readonly Note[],
): Record<string, unknown> {
  const byWords = new Map(notes.filter((n) => n.find).map((n) => [n.find, n]));
  if (!byWords.size) return data;
  // The longest first, so "John 3:16-18" isn't taken for "John 3:16".
  const words = [...byWords.keys()].sort((a, b) => b.length - a.length);
  const any = new RegExp(
    words.map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|"),
    "gu",
  );

  return Object.fromEntries(
    Object.entries(data).map(([field, value], at) => {
      if (!isText(value)) return [field, value];
      const ids = new Map<string, string>();
      const split = (node: TextNode): TextNode[] => {
        const text = node.text ?? "";
        const out: TextNode[] = [];
        let done = 0;
        for (const { 0: found, index } of text.matchAll(any)) {
          const end = index + found.length;
          // Not in the middle of a word or a number.
          const inside =
            (letter.test(found[0] ?? "") && letter.test(text[index - 1] ?? "")) ||
            (letter.test(found.at(-1) ?? "") && letter.test(text[end] ?? ""));
          const note = byWords.get(found);
          if (inside || !note) continue;
          const id = ids.get(found) ?? `note-${at + 1}-${ids.size + 1}`;
          ids.set(found, id);
          if (index > done) out.push({ ...node, text: text.slice(done, index) });
          const { title, text: says, link } = note;
          // A comma after a button could start a new line, so it goes along, outside the button.
          const after = /^[,.;:!?)\]”’"']*/.exec(text.slice(end))?.[0].length ?? 0;
          const mark = { type: "note", attrs: { id, title, text: says, link, after } };
          done = end + after;
          out.push({
            ...node,
            text: text.slice(index, done),
            marks: [...(node.marks ?? []), mark],
          });
        }
        if (done < text.length) out.push({ ...node, text: text.slice(done) });
        return out;
      };
      const walk = (node: TextNode): TextNode[] => {
        if (without.has(node.type)) return [node];
        if (node.text) return isPlain(node) ? split(node) : [node];
        return [node.content ? { ...node, content: node.content.flatMap(walk) } : node];
      };
      return [field, walk(value)[0]];
    }),
  );
}

/**
 * How words with a note and the note look when a theme says nothing about them. `:where` leaves a
 * theme's own `.cf-note` and `.cf-note-card` in charge, while its rules for every `button` aren't.
 */
export const noteCss = `
:where(.cf-noted) { white-space: nowrap; }
button:where(.cf-note) { display: inline; margin: 0; padding: 0; border: 0; border-radius: 0; background: none; color: inherit; font: inherit; white-space: normal; letter-spacing: inherit; text-align: inherit; text-decoration: underline dotted; text-underline-offset: .2em; cursor: pointer; }
:where(.cf-note-card) { box-sizing: border-box; width: max-content; max-width: min(24rem, calc(100vw - 2rem)); max-height: 50vh; overflow: auto; padding: .9rem 1.1rem; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: .5rem; background: var(--cf-color-background, Canvas); color: var(--cf-color-text, CanvasText); font-size: 1rem; font-style: normal; font-weight: 400; line-height: 1.55; text-align: start; white-space: pre-line; box-shadow: 0 .5rem 2rem rgb(0 0 0 / .18); }
:where(.cf-note-title, .cf-note-link) { display: block; }
:where(.cf-note-title) { margin-bottom: .3rem; }
:where(.cf-note-link) { margin-top: .5rem; }
@supports (position-area: block-end) { :where(.cf-note-card) { margin: .4rem 1rem; position-area: block-end; position-try-fallbacks: flip-block; } }
`;
