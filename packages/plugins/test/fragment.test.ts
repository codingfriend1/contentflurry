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
        { plugin: "demo" },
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
      { plugin: "demo" },
    );
    expect(html).toBe("alert(1)<a>click</a><a>x</a><input>");
  });

  it("lets forms post only to the plugin's own routes and marks outside links", () => {
    expect(
      fragmentToHtml(
        { tag: "form", attrs: { action: "/_p/demo/go", method: "post" } },
        { plugin: "demo" },
      ),
    ).toBe('<form action="/_p/demo/go" method="post"></form>');
    expect(
      fragmentToHtml({ tag: "form", attrs: { action: "/_p/other/go" } }, { plugin: "demo" }),
    ).toBe("<form></form>");
    const action = (to: string) =>
      fragmentToHtml({ tag: "form", attrs: { action: to } }, { plugin: "demo" });
    expect(action("/_p/demo/go?x=1")).toBe('<form action="/_p/demo/go?x=1"></form>');
    // A browser follows these to somewhere else on the site.
    for (const away of [
      "/_p/demo/../../admin/sign-in/email",
      "/_p/demo/%2e%2e/x",
      "/_p/demo/..\\..\\x",
      "/_p/demo/go/../../../x",
    ])
      expect(action(away)).toBe("<form></form>");
    expect(
      fragmentToHtml(
        { tag: "a", attrs: { href: "https://x.example" }, children: ["x"] },
        { plugin: "demo" },
      ),
    ).toBe('<a href="https://x.example" rel="noopener noreferrer">x</a>');
  });

  it("shows only the site's own pictures, by id", () => {
    const picture = (id: string) =>
      id === "m1"
        ? { url: "/media/a.webp", alt: 'A "b"', width: 4, height: 3, srcset: null }
        : null;
    const img = (attrs: Record<string, string>) =>
      fragmentToHtml({ tag: "p", children: [{ tag: "img", attrs }] }, { plugin: "demo", picture });
    expect(img({ media: "m1", src: "https://evil.example/x.png", onerror: "x()" })).toBe(
      '<p><img src="/media/a.webp" alt="A &quot;b&quot;" width="4" height="3" loading="lazy"></p>',
    );
    expect(img({ media: "m1", alt: "", class: "c" })).toContain('alt=""');
    expect(img({ media: "m2" })).toBe("<p></p>");
    expect(img({ src: "https://evil.example/x.png" })).toBe("<p></p>");
  });

  it("shows an interactive part in a locked frame, and what it's given stays text", () => {
    const parts = new Map([["quiz", "quiz-1.html"]]);
    const draw = (attrs: Record<string, unknown>) =>
      fragmentToHtml(
        { tag: "interactive", attrs, children: [{ tag: "p", children: ["<i>"] }] },
        { plugin: "demo", parts },
      );
    const html = draw({ part: "quiz", title: '"><script>', props: { a: '"<' }, height: "9e9" });
    expect(html).toContain(
      'src="/_interactive/quiz-1.html" name="{&quot;a&quot;:&quot;\\&quot;&lt;&quot;}"',
    );
    expect(html).toContain('title="&quot;&gt;&lt;script&gt;" width="100%" height="5000"');
    expect(html).toContain('sandbox="allow-scripts allow-top-navigation-by-user-activation"');
    expect(html).toContain("<noscript><p>&lt;i&gt;</p></noscript>");
    expect(() => draw({ part: "other", title: "x" })).toThrow("has no interactive/other.tsx");
  });

  it("draws charts and same-page links only on the plugin's admin page", () => {
    const nodes = [
      {
        tag: "chart",
        attrs: { kind: "bars", label: "Sources", bars: [{ name: "<Search>", value: 3 }] },
      },
      { tag: "a", attrs: { href: "?days=7" }, children: ["Week"] },
      {
        tag: "table",
        children: [
          { tag: "tr", children: [{ tag: "th", attrs: { scope: "row" }, children: ["A"] }] },
        ],
      },
    ];
    expect(fragmentToHtml(nodes, { plugin: "demo" })).toBe(
      '<a>Week</a><table><tr><th scope="row">A</th></tr></table>',
    );
    const admin = fragmentToHtml(nodes, {
      plugin: "demo",
      adminPage: "/admin/plugins/demo/pages/x",
    });
    expect(admin).toContain("<figcaption>Sources</figcaption>");
    expect(admin).toContain("&lt;Search&gt;");
    // Nothing of a plugin's runs in the admin.
    const part = { tag: "interactive", attrs: { part: "x" }, children: ["Without"] };
    expect(fragmentToHtml(part, { plugin: "demo", adminPage: "/admin/plugins/demo/pages/x" })).toBe(
      "Without",
    );
    expect(admin).toContain('<a href="/admin/plugins/demo/pages/x?days=7">Week</a>');
  });
});
