import { markdownToDoc } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { fitsEditor } from "../editor/fits.ts";
import { normalizeDoc } from "../editor/normalize.ts";

const markdown = `## Heading

Some **bold**, *italic*, ~~struck~~, \`code\` and a [link](https://example.com/a).  
After a break.[^1]

1. one
2. two

3) three

- a
- b

> A quote

\`\`\`ts
const x = 1;
\`\`\`

---

![A coin](/media/0190a0b4-1c2d-7e3f-8a9b-0c1d2e3f4a5b/coin.jpg "The caption")

![A boat](/boat.jpg){.right .small}

https://www.youtube.com/watch?v=dQw4w9WgXcQ

| A | B |
| - | - |
| 1 | 2 |

::: callout warning
Mind the **gap**.

[More](/more){.button}
:::

::: banner
## Join us
:::

::: key-points
- One
:::

::plugin newsletter

::plugin shop/cart

::: features
### One
Words

### Two
:::

[^1]: The footnote, with **bold**.
`;

describe("the rich text editor's schema", () => {
  it("holds everything the Markdown editor and importer produce, unchanged", () => {
    const doc = markdownToDoc(markdown);
    const types = new Set<string>();
    const walk = (n: { type?: string; content?: unknown[] }) => {
      if (n.type) types.add(n.type);
      for (const c of n.content ?? []) walk(c as never);
    };
    walk(doc as never);
    expect([...types].sort()).toEqual(
      expect.arrayContaining([
        "embed",
        "footnoteRef",
        "footnotes",
        "image",
        "table",
        "codeBlock",
        "orderedList",
        "callout",
        "banner",
        "themeBlock",
        "feature",
        "button",
        "plugin",
      ]),
    );
    expect(fitsEditor(doc)).toBe(true);
    expect(fitsEditor(normalizeDoc(doc))).toBe(true);
  });

  it("refuses documents it would change, so they stay in the Markdown box", () => {
    const inlineImage = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "image", attrs: { src: "/a.png" } }] }],
    };
    expect(fitsEditor(inlineImage)).toBe(false);
    expect(fitsEditor({ type: "doc", content: [{ type: "mystery" }] })).toBe(false);
    expect(
      fitsEditor({
        type: "doc",
        content: [{ type: "embed", attrs: { url: "https://x", unknown: 1 } }],
      }),
    ).toBe(false);
  });
});
