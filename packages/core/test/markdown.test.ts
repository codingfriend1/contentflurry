import { describe, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "../src/index.ts";

describe("Markdown ↔ ProseMirror", () => {
  it("converts common Markdown into structured nodes", () => {
    const doc = markdownToDoc(
      "# Title\n\nSome **bold** and *italic* with a [link](https://example.com).\n\n- one\n- two\n\n> quoted\n\n![Alt](/img.jpg)\n\n```js\nx()\n```",
    );
    expect(doc.content?.map((n) => n.type)).toEqual([
      "heading",
      "paragraph",
      "bulletList",
      "blockquote",
      "image",
      "codeBlock",
    ]);
    expect(doc.content?.[0]?.attrs).toEqual({ level: 2 });
    expect(doc.content?.[1]?.content?.[1]).toEqual({
      type: "text",
      text: "bold",
      marks: [{ type: "bold" }],
    });
    expect(doc.content?.[2]?.content?.[0]?.content?.[0]?.type).toBe("paragraph");
  });

  it("never stores raw HTML", () => {
    const doc = markdownToDoc("<script>alert(1)</script>\n\nok");
    // The tag survives only as visible text, which themes escape on render.
    expect(doc.content?.[0]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "<script>alert(1)</script>" }],
    });
  });

  it("round-trips back to Markdown", () => {
    const src = "## Heading\n\nA **b** *i* `c` [l](/x)\n\n- a\n- b\n\n---";
    expect(docToMarkdown(markdownToDoc(src))).toBe(src);
  });
});
