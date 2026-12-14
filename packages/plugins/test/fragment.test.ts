import { describe, expect, it } from "vitest";
import { fragmentToHtml } from "../src/index.ts";

describe("fragmentToHtml", () => {
  it("escapes text and keeps allowed elements and attributes", () => {
    expect(
      fragmentToHtml(
        {
          tag: "p",
          attrs: { class: "x", onclick: "evil()" },
          children: ["<b>hi</b> & ", { tag: "strong", children: ["yo"] }],
        },
        "demo",
      ),
    ).toBe('<p class="x">&lt;b&gt;hi&lt;/b&gt; &amp; <strong>yo</strong></p>');
  });

  it("drops scripts, styles, iframes and unsafe links but keeps their text", () => {
    const html = fragmentToHtml(
      [
        { tag: "script", children: ["alert(1)"] },
        { tag: "iframe", attrs: { src: "https://evil.example" } },
        { tag: "a", attrs: { href: "javascript:alert(1)" }, children: ["click"] },
        { tag: "a", attrs: { href: "//evil.example" }, children: ["x"] },
        { tag: "input", attrs: { type: "image", src: "x", onfocus: "y" } },
      ],
      "demo",
    );
    expect(html).toBe("alert(1)<a>click</a><a>x</a><input>");
  });

  it("lets forms post only to the plugin's own routes and marks outside links", () => {
    expect(
      fragmentToHtml({ tag: "form", attrs: { action: "/_p/demo/go", method: "post" } }, "demo"),
    ).toBe('<form action="/_p/demo/go" method="post"></form>');
    expect(fragmentToHtml({ tag: "form", attrs: { action: "/_p/other/go" } }, "demo")).toBe(
      "<form></form>",
    );
    expect(
      fragmentToHtml({ tag: "a", attrs: { href: "https://x.example" }, children: ["x"] }, "demo"),
    ).toBe('<a href="https://x.example" rel="noopener noreferrer">x</a>');
  });
});
