import { describe, expect, it } from "vitest";
import { textsOf, withNotes } from "../src/notes.ts";

const text = (words: string, ...marks: string[]) => ({
  type: "text",
  text: words,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const block = (type: string, ...content: object[]) => ({ type, content });
const body = (...content: object[]) => ({ title: "Cats", body: block("doc", ...content) });

describe("notes in the text", () => {
  it("looks only where a note fits", () => {
    const data = body(
      block("heading", text("A heading")),
      block("paragraph", text("Plain "), text("bold", "bold"), text("linked", "link")),
      block("blockquote", block("paragraph", text("Quoted"), text("code", "code"))),
      block("codeBlock", text("More code")),
    );
    expect(textsOf(data)).toEqual(["Plain ", "bold", "Quoted"]);
  });

  it("marks whole words, the longest first, and leaves the rest as it is", () => {
    const data = body(
      block("paragraph", text("A cat, a cat flap (1.5) and a concat.", "italic")),
      block("heading", text("cat")),
    );
    const before = structuredClone(data);
    const noted = withNotes(data, [
      { find: "cat", text: "An animal" },
      { find: "cat flap", text: "A door" },
      { find: "1.5", text: "A number" },
      { find: "dog", text: "Not here" },
    ]);
    const [p, h] = (noted.body as { content: { content: { text: string; marks?: object[] }[] }[] })
      .content;
    expect(p?.content.map((n) => [n.text, n.marks?.length])).toEqual([
      ["A ", 1],
      ["cat,", 2],
      [" a ", 1],
      ["cat flap", 2],
      [" (", 1],
      ["1.5)", 2],
      [" and a concat.", 1],
    ]);
    expect(p?.content[1]?.marks?.[1]).toMatchObject({
      type: "note",
      attrs: { id: "note-2-1", text: "An animal", after: 1 },
    });
    expect(h?.content).toEqual([text("cat")]);
    expect(data).toEqual(before);
    expect(withNotes(data, [])).toBe(data);
  });
});
