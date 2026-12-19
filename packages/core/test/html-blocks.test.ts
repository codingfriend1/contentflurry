import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  Broker,
  cleanHtml,
  docToMarkdown,
  htmlToText,
  markdownToDoc,
  openDatabase,
  type PMNode,
  type Principal,
} from "../src/index.ts";

describe("cleaning old HTML", () => {
  it("keeps ordinary content", () => {
    const html =
      '<h2>Title</h2><p>A <a href="/about?a=1&amp;b=2#x">link</a> &amp; <em>more</em></p>' +
      "<details open><summary>Q</summary>A</details><dl><dt>T</dt><dd>D</dd></dl>" +
      '<table><tbody><tr><td colspan="2">x</td></tr></tbody></table>';
    expect(cleanHtml(html)).toBe(html);
    expect(cleanHtml('<audio src="https://a.example/talk one.mp3"></audio>')).toBe(
      '<audio src="https://a.example/talk one.mp3" controls preload="none"></audio>',
    );
    expect(cleanHtml('<img src="/media/1/a.jpg" width="10">')).toBe(
      '<img src="/media/1/a.jpg" width="10" alt="" loading="lazy" decoding="async">',
    );
  });

  // Payloads from the usual lists of ways past an HTML filter.
  const attacks = [
    "<script>alert(1)</script>",
    "<scr<script>ipt>alert(1)</scr</script>ipt>",
    "<img src=x onerror=alert(1)>",
    '<img src="/a.png" onload="alert(1)" style="position:fixed">',
    "<svg onload=alert(1)><a href='javascript:alert(1)'>x</a></svg>",
    "<math><mtext><table><mglyph><style><!--</style><img title='--&gt;&lt;img src=1 onerror=alert(1)&gt;'>",
    "<noscript><p title='</noscript><img src=x onerror=alert(1)>'>",
    "<a href='javascript:alert(1)'>x</a>",
    "<a href='&#106;avascript:alert(1)'>x</a>",
    "<a href='java\tscript:alert(1)'>x</a>",
    "<a href='\u0001javascript:alert(1)'>x</a>",
    "<a href=' JaVaScRiPt:alert(1)'>x</a>",
    "<a href='data:text/html,<script>alert(1)</script>'>x</a>",
    "<a href='vbscript:msgbox(1)'>x</a>",
    "<iframe src='javascript:alert(1)'></iframe>",
    "<iframe srcdoc='<script>alert(1)</script>'></iframe>",
    "<form action='https://evil.example'><input name=password><button>Go</button></form>",
    "<video poster='javascript:alert(1)' src='data:text/html,x' onplay=alert(1)></video>",
    "<base href='https://evil.example/'><meta http-equiv=refresh content='0;url=//evil.example'>",
    "<style>body{display:none}</style><link rel=stylesheet href=//evil.example/x.css>",
    "<p style='position:fixed;inset:0' class='admin' id='main' name='x'>x</p>",
    "<textarea></textarea><img src=x onerror=alert(1)></textarea>",
    "<x-custom onclick=alert(1)>x</x-custom>",
    "<!--><img src=x onerror=alert(1)>-->",
    '<p title="x" "onmouseover=alert(1)">x</p>',
    "<cf-slot name='footer'></cf-slot>",
    "<![CDATA[<script>alert(1)</script>]]>",
    "<template><script>alert(1)</script></template>",
    "</div></main><h1>Out</h1>",
  ];
  const tag = /<(\/?)([a-z][^\s>]*)([^>]*)>/gi;
  const safeAttrs = /^(?: (?:href|src|alt|loading|decoding|controls|preload)(?:="[^"<>]*")?)*$/;

  it.each(attacks)("makes %s harmless", (html) => {
    const out = cleanHtml(html);
    expect(out).not.toMatch(
      /<(?:script|style|svg|math|form|input|iframe|base|meta|link|cf-slot|h1)/i,
    );
    const open: string[] = [];
    for (const [, close, name = "", attrs = ""] of out.matchAll(tag)) {
      if (close) expect(open.pop()).toBe(name);
      else if (!["img", "br", "hr"].includes(name)) open.push(name);
      expect(attrs).toMatch(safeAttrs);
      expect(attrs).not.toMatch(/="\s*(?:javascript|vbscript|data):/i);
    }
    // Everything opened is closed and nothing else is, so it can't break out of its box.
    expect(open).toEqual([]);
    // What's left is already clean.
    expect(cleanHtml(out)).toBe(out);
  });

  it("survives random mixtures of the same pieces", () => {
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const pieces = attacks.flatMap((a) => a.split(/(?=[<>'"])/));
    for (let i = 0; i < 3000; i++) {
      const html = Array.from({ length: 12 }, () => pieces[next(pieces.length)]).join("");
      const out = cleanHtml(html);
      for (const [, , , attrs = ""] of out.matchAll(tag)) {
        expect(attrs).toMatch(safeAttrs);
        expect(attrs).not.toMatch(/="\s*(?:javascript|vbscript|data):/i);
      }
      expect(out).not.toMatch(/<(?:script|style|svg|math|form|input|iframe|cf-slot)/i);
    }
  });

  it("copes with absurd nesting, and stray list and table parts", () => {
    expect(() => cleanHtml("<div>".repeat(50_000))).not.toThrow();
    expect(() => htmlToText("<div>".repeat(50_000))).not.toThrow();
    expect(cleanHtml("<li>a</li><td>b</td><summary>c</summary>")).toBe("abc");
  });

  it("turns another site's frame into a link", () => {
    expect(cleanHtml('<iframe src="https://maps.example/x" title="Our map"></iframe>')).toBe(
      '<a href="https://maps.example/x">Our map</a>',
    );
  });
});

describe("HTML blocks in documents", () => {
  const owner: Principal = { id: "u1", kind: "user", name: "Owner", roles: ["owner"] };
  const author: Principal = { id: "u2", kind: "user", name: "Author", roles: ["writer"] };
  const block = (html: string): PMNode => ({ type: "legacyHtml", attrs: { html } });
  const doc = (...content: PMNode[]): PMNode => ({ type: "doc", content });

  it("go through Markdown and back unchanged", () => {
    for (const html of ["<p>One</p>\n\n<p>Two</p>", "<pre>```\ncode\n````</pre>"]) {
      const body = doc(block(html), { type: "paragraph", content: [{ type: "text", text: "x" }] });
      expect(markdownToDoc(docToMarkdown(body))).toEqual(body);
    }
  });

  it("take permission to add or change, but not to keep, move or remove", () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-html-"));
    const broker = new Broker({
      db: openDatabase(join(dir, "site.db")),
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
    });
    broker.principal(owner);
    broker.principal(author);
    const body = doc(block("<b>old</b>"));
    expect(() => broker.createDraft(author, "posts", { title: "a", slug: "a", body })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    const post = broker.createDraft(author, "posts", { title: "a", slug: "a" });
    const byOwner = broker.updateDraft(owner, post.id, { body }, { baseVersionId: post.versionId });
    const text: PMNode = { type: "paragraph", content: [{ type: "text", text: "new" }] };
    const moved = broker.updateDraft(
      author,
      post.id,
      { body: doc(text, { type: "blockquote", content: [block("<b>old</b>")] }) },
      { baseVersionId: byOwner.versionId },
    );
    expect(() =>
      broker.updateDraft(
        author,
        post.id,
        { body: doc({ type: "blockquote", content: [block("<b>changed</b>")] }) },
        { baseVersionId: moved.versionId },
      ),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH001" }));
    broker.updateDraft(author, post.id, { body: doc(text) }, { baseVersionId: moved.versionId });
  });
});
