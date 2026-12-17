import { docToMarkdown, htmlToText, markdownToDoc, type PMNode } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { type ConvertContext, htmlToDoc, imageSources } from "../src/index.ts";

const warnings: string[] = [];
const ctx: ConvertContext = {
  link: (href) =>
    href.startsWith("https://old.example/articles/")
      ? href.replace("https://old.example/articles/", "/blog/").replace(/\/$/, "")
      : href,
  image: (src) =>
    src.includes("old.example")
      ? {
          src: "/media/0190b6a0-0000-7000-8000-000000000001/a.jpg",
          mediaId: "0190b6a0-0000-7000-8000-000000000001",
        }
      : null,
  html: true,
  warn: (m) => warnings.push(m),
};

const convert = (html: string) => htmlToDoc(html, ctx);
const types = (doc: PMNode) => doc.content?.map((n) => n.type);
/** Saving as Markdown and reading it back must not change imported content. */
const stable = (doc: PMNode) => expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);

describe("WordPress HTML → rich text", () => {
  it("converts the common blocks and marks", () => {
    const doc = convert(`
      <h1>Title</h1>
      <p>Some <strong>bold</strong> and <em>italic</em>, with a <a href="https://old.example/articles/grace/">link</a>.</p>
      <ul><li>one</li><li><p>two</p></li></ul>
      <ol start="3"><li>three</li></ol>
      <blockquote><p>Quoted</p></blockquote>
      <pre><code>x = 1</code></pre>
      <hr>`);
    expect(types(doc)).toEqual([
      "heading",
      "paragraph",
      "bulletList",
      "orderedList",
      "blockquote",
      "codeBlock",
      "horizontalRule",
    ]);
    expect(doc.content?.[0]?.attrs).toEqual({ level: 2 });
    expect(doc.content?.[1]?.content).toContainEqual({
      type: "text",
      text: "link",
      marks: [{ type: "link", attrs: { href: "/blog/grace" } }],
    });
    expect(doc.content?.[3]?.attrs).toEqual({ start: 3 });
    stable(doc);
  });

  it("turns both common footnote formats into real footnotes", () => {
    const a =
      convert(`<p>Grace<sup id="fnref1:1"><a class="footnote-ref" href="#fn%3A1">7</a></sup>.</p>
      <div class="footnotes"><hr><ol><li id="fn:1"><p>Romans 5:17&#160;<a class="footnote-backref" href="#fnref1%3A1" rev="footnote">&#8617;</a></p></li></ol></div>`);
    const b =
      convert(`<p>Peace<sup class="footnote-ref"><a href="#fn1" id="fnref1">[1]</a></sup></p>
      <hr class="footnotes-sep"><section class="footnotes"><ol class="footnotes-list">
      <li class="footnote-item" id="fn1"><p>John 14:27 <a href="#fnref1" class="footnote-backref">↩︎</a></p></li></ol></section>`);
    for (const doc of [a, b]) {
      expect(types(doc)).toEqual(["paragraph", "footnotes"]);
      expect(doc.content?.[0]?.content).toContainEqual({
        type: "footnoteRef",
        attrs: { label: "1" },
      });
      const note = doc.content?.[1]?.content?.[0];
      expect(note?.attrs).toEqual({ label: "1" });
      // The back-link and the non-breaking space before it are gone.
      expect(note?.content?.[0]?.content?.at(-1)?.text).toMatch(/\d$/);
      stable(doc);
    }
  });

  it("keeps tables, videos and captioned images", () => {
    const doc = convert(`
      <table><thead><tr><th><strong>Book</strong></th><th>Theme</th></tr></thead>
      <tbody><tr><td>Ruth &#8211; one</td><td>Love</td></tr></tbody></table>
      <div class="videoWrapper"><iframe src="https://www.youtube.com/embed/kJ6QruGbbwc?si=abc" title="Video"></iframe></div>
      <figure class="wp-block-image"><img src="https://old.example/a-300x200.jpg" alt="A coin"><figcaption>A coin</figcaption></figure>`);
    expect(types(doc)).toEqual(["table", "embed", "image"]);
    expect(doc.content?.[0]?.content?.[1]?.content?.[0]).toEqual({
      type: "tableCell",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Ruth – one" }] }],
    });
    expect(doc.content?.[1]?.attrs).toEqual({ url: "https://www.youtube.com/watch?v=kJ6QruGbbwc" });
    expect(doc.content?.[2]?.attrs).toMatchObject({
      alt: "A coin",
      caption: "A coin",
      src: "/media/0190b6a0-0000-7000-8000-000000000001/a.jpg",
    });
    stable(doc);
  });

  it("keeps images at the side WordPress put them", () => {
    const doc = convert(`
      <figure class="wp-block-image alignright size-medium"><img src="https://old.example/a.jpg" alt="A"></figure>
      <p><img class="alignleft" src="https://old.example/b.jpg" alt="B">Beside it</p>
      <figure class="wp-block-image aligncenter"><img src="https://old.example/c.jpg" alt="C"></figure>`);
    const images = doc.content?.filter((n) => n.type === "image");
    expect(images?.map((n) => n.attrs?.align)).toEqual(["right", "left", undefined]);
    stable(doc);
  });

  it("lifts images out of paragraphs and keeps videos in footnotes as links", () => {
    const doc = convert(`<p>Before <img src="https://old.example/x.jpg" alt="x"> after</p>
      <p>See<sup><a href="#fn:1">1</a></sup></p>
      <div class="footnotes"><ol><li id="fn:1"><p>A talk. <iframe src="https://www.youtube.com/embed/wR9GWpSGyBU" title="The talk"></iframe>.</p></li></ol></div>`);
    expect(types(doc)).toEqual(["paragraph", "image", "paragraph", "paragraph", "footnotes"]);
    const note = doc.content?.[4]?.content?.[0]?.content?.[0];
    expect(note?.content).toContainEqual({
      type: "text",
      text: "The talk",
      marks: [{ type: "link", attrs: { href: "https://www.youtube.com/watch?v=wR9GWpSGyBU" } }],
    });
    stable(doc);
  });

  it("drops scripts, forms and hidden UI but keeps visible text", () => {
    warnings.length = 0;
    const doc =
      convert(`<p class="optout"><span>Counted.</span><span hidden>Not counted.</span><button>Stop</button></p>
      <script>alert(1)</script><style>p{}</style><p onclick="x()">Text <span style="color:red">here</span></p>`);
    expect(docToMarkdown(doc)).toBe("Counted.\n\nText here");
    expect(warnings).toEqual([
      "Dropped a <button> element.",
      "Dropped a <script> element.",
      "Dropped a <style> element.",
    ]);
  });

  it("refuses unsafe links and frames but keeps their text", () => {
    const doc = convert(
      `<p><a href="javascript:alert(1)">click</a></p><iframe src="http://insecure.example/"></iframe>`,
    );
    expect(doc.content).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "click" }] },
    ]);
  });

  it("links bare addresses and keeps spaces outside bold, like Markdown would", () => {
    const doc = convert(
      `<p>Source: https://example.org/book.html and<strong> the end </strong>here.</p>`,
    );
    expect(doc.content?.[0]?.content).toEqual([
      { type: "text", text: "Source: " },
      {
        type: "text",
        text: "https://example.org/book.html",
        marks: [{ type: "link", attrs: { href: "https://example.org/book.html" } }],
      },
      { type: "text", text: " and " },
      { type: "text", text: "the end", marks: [{ type: "bold" }] },
      { type: "text", text: " here." },
    ]);
    stable(doc);
  });

  it("reads titles and image sources", () => {
    expect(htmlToText("Grace &amp; <em>Truth</em>&#8217;s")).toBe("Grace & Truth’s");
    expect(
      imageSources(`<p><img src="/a.jpg"><span><img src="https://x/b.png"></span></p>`),
    ).toEqual(["/a.jpg", "https://x/b.png"]);
  });
});

describe("what structured text has no form for", () => {
  const html = `<p>Listen <audio src="https://old.example/talk.mp3" onplay="x()"></audio> here</p>
    <details><summary>Why?</summary><p>See <a href="https://old.example/articles/grace/">this</a></p></details>
    <table><tr><td colspan="2"><img src="https://old.example/a.jpg" alt="A"></td></tr></table>`;

  it("is kept as cleaned HTML, pointing at the new site", () => {
    const doc = convert(html);
    expect(types(doc)).toEqual([
      "paragraph",
      "legacyHtml",
      "paragraph",
      "legacyHtml",
      "legacyHtml",
    ]);
    const kept = doc.content?.map((n) => String(n.attrs?.html ?? "")) ?? [];
    expect(kept[1]).not.toContain("onplay");
    expect(kept[3]).toContain('<a href="/blog/grace">this</a>');
    expect(kept[4]).toContain('<img src="/media/0190b6a0');
    stable(doc);
  });

  it("keeps only its text when the importer may not add HTML", () => {
    const doc = htmlToDoc(html, { ...ctx, html: false });
    expect(JSON.stringify(doc)).not.toContain("legacyHtml");
    expect(docToMarkdown(doc)).toContain("Why?");
  });
});
