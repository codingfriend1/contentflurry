import { docToMarkdown, markdownToDoc, type PMNode } from "@contentflurry/text";
import { describe, expect, it } from "vitest";
import { Broker, checkContent, openDatabase, type Principal } from "../src/index.ts";

const same = (doc: PMNode) => expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
const text = (words: string): PMNode => ({ type: "text", text: words });
const para = (words: string): PMNode => ({ type: "paragraph", content: [text(words)] });
const types = (markdown: string) => markdownToDoc(markdown).content?.map((n) => n.type);

describe("callouts, banners, buttons and rows of features in Markdown", () => {
  it("come out as blocks made of blocks", () => {
    const doc = markdownToDoc(`Before
::: callout tip
Plant **early**.
:::

::: banner
## Join us

[Sign up](/join){.button}
:::

::: features
### Fast
It is.

### Free
It is too.
:::`);
    expect(doc.content?.map((n) => n.type)).toEqual(["paragraph", "callout", "banner", "features"]);
    expect(doc.content?.[1]?.attrs).toEqual({ tone: "tip" });
    expect(doc.content?.[2]?.content?.[1]).toEqual({
      type: "button",
      attrs: { href: "/join" },
      content: [text("Sign up")],
    });
    expect(doc.content?.[3]?.content?.map((n) => [n.type, n.content?.length])).toEqual([
      ["feature", 2],
      ["feature", 2],
    ]);
    same(doc);
  });

  it("survive colons, code samples and being inside one another", () => {
    const code: PMNode = {
      type: "codeBlock",
      attrs: { language: null },
      content: [text("::: callout\n:::\n::::")],
    };
    const callout: PMNode = { type: "callout", content: [code, para("::: ends")] };
    same({ type: "doc", content: [callout, para("After")] });
    same({
      type: "doc",
      content: [{ type: "blockquote", content: [{ type: "callout", content: [callout] }] }],
    });
    same({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [para("One"), callout] }],
        },
      ],
    });
    expect(types("::: callout\n::: banner\nIn\n:::\nStill in\n:::\nOut")).toEqual([
      "callout",
      "paragraph",
    ]);
  });

  it("stay plain text when they aren't closed or have no name", () => {
    expect(types("::: callout\nWords")).toEqual(["paragraph"]);
    expect(types(":::\nWords\n:::")).toEqual(["paragraph"]);
    expect(types("::: Two words\nWords\n:::")).toEqual(["paragraph"]);
    same({ type: "doc", content: [para("::: callout"), para("x"), para(":::")] });
  });

  it("can be a theme's own, by any other name", () => {
    const doc = markdownToDoc("::: key-points\n- One\n\n::: callout tip\nIn\n:::\n:::");
    expect(doc.content).toMatchObject([
      { type: "themeBlock", attrs: { name: "key-points" }, content: [{ type: "bulletList" }, {}] },
    ]);
    same(doc);
  });

  it("take no longer when there are very many that never close", () => {
    const started = performance.now();
    expect(types("::: banner\n".repeat(50_000))).toEqual(["paragraph"]);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("make a button only of a link with nothing around it", () => {
    const link = (words: string): PMNode => ({
      ...text(words),
      marks: [{ type: "link", attrs: { href: "/a" } }],
    });
    expect(types("See [this](/a){.button}")).toEqual(["paragraph"]);
    expect(types("[A **bold** one](/a){.button}")).toEqual(["button"]);
    // Someone really typed the braces.
    same({
      type: "doc",
      content: [{ type: "paragraph", content: [link("A"), text("{.button}")] }],
    });
    for (const button of [
      { type: "button", content: [] },
      { type: "button", attrs: { href: "/a" }, content: [] },
      { type: "button", content: [text("No address")] },
      {
        type: "button",
        attrs: { href: "/a_(b)".replace(/[()]/g, encodeURIComponent) },
        content: [text("[x] *y*")],
      },
    ])
      same({ type: "doc", content: [button] });
  });
});

it("puts what a plugin shows on a line of its own", () => {
  const piece = (attrs: Record<string, string>): PMNode => ({ type: "plugin", attrs });
  same({
    type: "doc",
    content: [
      para("Before"),
      piece({ plugin: "newsletter" }),
      piece({ plugin: "shop", piece: "article.end" }),
      { type: "blockquote", content: [piece({ plugin: "newsletter" })] },
      para("::plugin newsletter"),
    ],
  });
  expect(types("Words\n::plugin newsletter\nMore")).toEqual(["paragraph", "plugin", "paragraph"]);
  for (const not of [
    "::plugin",
    "::plugin Shop",
    "::plugin a b",
    '::plugin a"><b>',
    "a ::plugin b",
  ])
    expect(types(not)).toEqual(["paragraph"]);
});

it("points out a button that goes nowhere", () => {
  const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
  const broker = new Broker({ db: openDatabase(":memory:") });
  const body = markdownToDoc(
    "::: banner\n[Join](){.button}\n\n[Read](/nowhere){.button}\n\n[Away](https://example.com){.button}\n:::",
  );
  const found = checkContent(broker, owner, { type: "posts", data: { title: "A", body } });
  expect(found.filter((k) => k.what === "button" || k.what === "link")).toEqual([
    { what: "button", field: "body", text: "Join" },
    { what: "link", field: "body", href: "/nowhere", text: "Read", leads: "nowhere" },
  ]);
});
