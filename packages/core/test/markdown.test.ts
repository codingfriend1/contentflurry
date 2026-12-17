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

describe("Markdown for imported content", () => {
  const roundTrip = (src: string) => expect(docToMarkdown(markdownToDoc(src))).toBe(src);

  it("keeps footnotes as structured nodes", () => {
    const doc = markdownToDoc(
      "Grace[^1] and peace[^note].\n\n[^1]: First.\n[^note]: Second\n    \n    with two paragraphs.",
    );
    expect(doc.content?.[0]?.content?.[1]).toEqual({ type: "footnoteRef", attrs: { label: "1" } });
    const notes = doc.content?.[1];
    expect(notes?.type).toBe("footnotes");
    expect(notes?.content?.map((n) => n.attrs?.label)).toEqual(["1", "note"]);
    expect(notes?.content?.[1]?.content?.length).toBe(2);
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });

  it("keeps where an image goes and how wide it is", () => {
    const placed = (src: string) => markdownToDoc(src).content?.[0]?.attrs;
    expect(placed('![A boat](/b.jpg "At sea"){.right .small}')).toEqual({
      src: "/b.jpg",
      alt: "A boat",
      caption: "At sea",
      align: "right",
      size: "small",
    });
    expect(placed("![](/b.jpg){.large}")).toEqual({ src: "/b.jpg", alt: "", size: "large" });
    for (const mark of ["{.right .small}", "{.left}", "{.medium}"])
      roundTrip(`![A](/b.jpg)${mark}`);
    // Anything else is only words, and stays so.
    for (const words of ["{}", "{.huge}", "{.right} and more"])
      expect(markdownToDoc(`![A](/b.jpg)${words}`).content?.[0]?.type).toBe("paragraph");
    const typed = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "image", attrs: { src: "/b.jpg", alt: "A" } },
            { type: "text", text: "{.right .small}" },
          ],
        },
      ],
    };
    expect(markdownToDoc(docToMarkdown(typed))).toEqual(typed);
  });

  it("keeps tables", () => {
    roundTrip("| Book | Theme |\n| --- | --- |\n| Ruth | Loyal **love** |\n| a \\| b |  |");
    const doc = markdownToDoc("| A |\n| --- |\n| 1 |");
    expect(doc.content?.[0]?.content?.[1]).toEqual({
      type: "tableRow",
      content: [
        {
          type: "tableCell",
          content: [{ type: "paragraph", content: [{ type: "text", text: "1" }] }],
        },
      ],
    });
  });

  it("turns a video link alone on its line into an embed", () => {
    const doc = markdownToDoc(
      "<https://www.youtube.com/embed/kJ6QruGbbwc>\n\nSee https://youtu.be/kJ6QruGbbwc here.",
    );
    expect(doc.content?.[0]).toEqual({
      type: "embed",
      attrs: { url: "https://www.youtube.com/embed/kJ6QruGbbwc" },
    });
    expect(doc.content?.[1]?.type).toBe("paragraph");
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });

  it("keeps image captions and media ids", () => {
    const src = '![A coin](/media/0190b6a0-0000-7000-8000-000000000000/coin.jpg "Vespasian coin")';
    expect(markdownToDoc(src).content?.[0]).toEqual({
      type: "image",
      attrs: {
        src: "/media/0190b6a0-0000-7000-8000-000000000000/coin.jpg",
        alt: "A coin",
        caption: "Vespasian coin",
        mediaId: "0190b6a0-0000-7000-8000-000000000000",
      },
    });
    roundTrip(src);
  });

  it("escapes text that Markdown would read as markup", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "1. Not a list, *not* bold, [not] a link & &amp; <b>" }],
        },
        { type: "paragraph", content: [{ type: "text", text: "# not a heading" }] },
      ],
    };
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });

  it("keeps nested structure inside lists and quotes", () => {
    const doc = markdownToDoc("> quote\n>\n> - one\n> - two\n\n1. a\n\n   - nested\n2. b");
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
    expect(doc.content?.[0]?.content?.[1]?.type).toBe("bulletList");
  });

  it("wraps a run of marked text once", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "see ", marks: [{ type: "link", attrs: { href: "/x" } }] },
            {
              type: "text",
              text: "this",
              marks: [{ type: "link", attrs: { href: "/x" } }, { type: "bold" }],
            },
            { type: "text", text: " now" },
          ],
        },
      ],
    };
    expect(docToMarkdown(doc)).toBe("[see **this**](/x) now");
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });
});
