import {
  cleanHtml,
  linkifyInline,
  normalizeInline,
  type PMMark,
  type PMNode,
} from "@contentflurry/core";
import { videoEmbed } from "@contentflurry/schema/video";
import { type ChildNode, type Element, isTag, isText } from "domhandler";
import { parseDocument } from "htmlparser2";

// Turns WordPress post HTML into structured rich text (invariant 7). What structured text has no
// form for, such as a sound player or a table with merged cells, is kept as an HTML block. Anything
// else we don't understand keeps its text and loses its markup; scripts, styles and forms are dropped.

export interface ConvertContext {
  /** Rewrite a link, e.g. an old-site address to its new path. */
  link(href: string): string;
  /** The local image for a source URL, or null to drop the image. */
  image(src: string): { src: string; mediaId?: string } | null;
  /** Whether the importer may keep HTML blocks. Without it, their text is kept. */
  html: boolean;
  /** Something the owner should know about, e.g. content that was dropped. */
  warn(message: string): void;
}

const dropped = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "object",
  "embed",
  "svg",
  "canvas",
  "link",
  "meta",
  "head",
]);

const markOf: Record<string, PMMark> = {
  strong: { type: "bold" },
  b: { type: "bold" },
  em: { type: "italic" },
  i: { type: "italic" },
  u: { type: "underline" },
  s: { type: "strike" },
  strike: { type: "strike" },
  del: { type: "strike" },
  code: { type: "code" },
  kbd: { type: "code" },
};

/** Blocks that can sit inside a paragraph in HTML, and become blocks of their own here. */
const lifted = new Set(["image", "embed", "legacyHtml"]);

const classes = (el: Element) => (el.attribs.class ?? "").split(/\s+/);

/** The side WordPress put an image at, with the text beside it. */
const side = (el: Element): { align?: string } => {
  const align = ["left", "right"].find((v) => classes(el).includes(`align${v}`));
  return align ? { align } : {};
};

/** Every image URL in the HTML, so they can be downloaded before converting. */
export function imageSources(html: string): string[] {
  const out: string[] = [];
  const walk = (nodes: ChildNode[]) => {
    for (const n of nodes) {
      if (!isTag(n)) continue;
      if (n.name === "img" && n.attribs.src) out.push(n.attribs.src);
      walk(n.children);
    }
  };
  walk(parseDocument(html).children);
  return out;
}

export function htmlToDoc(html: string, ctx: ConvertContext): PMNode {
  const root = parseDocument(html);
  const notes = new Map<string, string>();
  collectFootnotes(root.children, notes);
  const conv = new Converter(ctx, notes);
  const content = conv.blocks(root.children);
  if (conv.footnotes.length) content.push({ type: "footnotes", content: conv.footnotes });
  return { type: "doc", content };
}

/** Footnote list items (`li id="fn:3"` inside a `.footnotes` container) → their labels. */
function collectFootnotes(nodes: ChildNode[], notes: Map<string, string>, inside = false): void {
  for (const n of nodes) {
    if (!isTag(n)) continue;
    const isList = inside || classes(n).includes("footnotes");
    if (isList && n.name === "li" && n.attribs.id) {
      let label = n.attribs.id.replace(/^fn[:_-]?/i, "").replace(/[^\w-]/g, "-") || "note";
      const base = label;
      for (let i = 2; [...notes.values()].includes(label); i++) label = `${base}-${i}`;
      notes.set(n.attribs.id, label);
    }
    collectFootnotes(n.children, notes, isList);
  }
}

class Converter {
  readonly footnotes: PMNode[] = [];
  /** Inside a footnote a video is a citation, so it stays a link instead of a player. */
  private inNote = false;
  private readonly ctx: ConvertContext;
  private readonly notes: Map<string, string>;

  constructor(ctx: ConvertContext, notes: Map<string, string>) {
    this.ctx = ctx;
    this.notes = notes;
  }

  blocks(nodes: ChildNode[]): PMNode[] {
    const out: PMNode[] = [];
    let run: PMNode[] = [];
    const flush = () => {
      out.push(...this.paragraphs(run));
      run = [];
    };
    for (const n of nodes) {
      if (isText(n)) {
        run.push(...this.inline([n], []));
        continue;
      }
      if (!isTag(n)) continue;
      const block = this.block(n);
      if (block === undefined) {
        run.push(...this.inline([n], []));
      } else {
        flush();
        out.push(...block);
      }
    }
    flush();
    return out;
  }

  /** Block nodes for an element, or undefined when it is inline content. */
  private block(el: Element): PMNode[] | undefined {
    const tag = el.name;
    if (el.attribs.hidden !== undefined) return [];
    if (dropped.has(tag)) {
      this.ctx.warn(`Dropped a <${tag}> element.`);
      return [];
    }
    if (classes(el).includes("footnotes") && (tag === "div" || tag === "section" || tag === "ol")) {
      this.collectNotes(el.children);
      return [];
    }
    if (tag === "hr" && classes(el).includes("footnotes-sep")) return [];
    if (tag === "p") return this.paragraphs(this.inline(el.children, []));
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      const content = this.trim(this.inline(el.children, []).filter((c) => !lifted.has(c.type)));
      return content.length
        ? [{ type: "heading", attrs: { level: Math.max(2, Number(heading[1])) }, content }]
        : [];
    }
    if (tag === "ul" || tag === "ol") {
      const items = el.children
        .filter((c): c is Element => isTag(c) && c.name === "li")
        .map((li) => ({ type: "listItem", content: this.blocks(li.children) }));
      if (!items.length) return [];
      const start = Number(el.attribs.start ?? 1);
      return [
        tag === "ul"
          ? { type: "bulletList", content: items }
          : start > 1
            ? { type: "orderedList", attrs: { start }, content: items }
            : { type: "orderedList", content: items },
      ];
    }
    if (tag === "blockquote") {
      const content = this.blocks(el.children);
      return content.length ? [{ type: "blockquote", content }] : [];
    }
    if (tag === "pre") {
      const text = textOf(el.children).replace(/\n$/, "");
      return [
        {
          type: "codeBlock",
          attrs: { language: null },
          content: text ? [{ type: "text", text }] : [],
        },
      ];
    }
    if (tag === "hr") return [{ type: "horizontalRule" }];
    if (tag === "table") return this.needsHtml(el) ? this.keep(el) : this.table(el);
    if (this.ctx.html && (tag === "details" || tag === "dl")) return this.keep(el);
    if (tag === "figure") return this.figure(el);
    if (tag === "img" || tag === "iframe") return this.paragraphs(this.inline([el], []));
    if (tag === "br") return [];
    if (
      [
        "div",
        "section",
        "article",
        "header",
        "footer",
        "main",
        "aside",
        "nav",
        "center",
        "details",
        "summary",
        "dl",
        "dt",
        "dd",
        "address",
        "figcaption",
        "body",
        "html",
      ].includes(tag)
    ) {
      return this.blocks(el.children);
    }
    return undefined;
  }

  /** Merged cells, and anything but a line of text in a cell, don't fit a structured table. */
  private needsHtml(table: Element): boolean {
    if (!this.ctx.html) return false;
    const look = (nodes: ChildNode[]): boolean =>
      nodes.some(
        (n) =>
          isTag(n) &&
          (Number(n.attribs.colspan) > 1 ||
            Number(n.attribs.rowspan) > 1 ||
            ["img", "ul", "ol", "table", "audio", "video", "iframe"].includes(n.name) ||
            look(n.children)),
      );
    return look(table.children);
  }

  /** The element as an HTML block, with its links and images pointing at the new site. */
  private keep(el: Element): PMNode[] {
    const html = cleanHtml([el], {
      link: (href) => this.ctx.link(href),
      image: (src) => this.ctx.image(src)?.src ?? null,
    });
    return html ? [{ type: "legacyHtml", attrs: { html } }] : [];
  }

  private collectNotes(nodes: ChildNode[]): void {
    for (const n of nodes) {
      if (!isTag(n)) continue;
      const label = n.name === "li" ? this.notes.get(n.attribs.id ?? "") : undefined;
      if (label) {
        this.inNote = true;
        this.footnotes.push({
          type: "footnote",
          attrs: { label },
          content: this.blocks(n.children),
        });
        this.inNote = false;
      } else {
        this.collectNotes(n.children);
      }
    }
  }

  private figure(el: Element): PMNode[] {
    const caption = findTag(el, "figcaption");
    const captionText = caption ? textOf(caption.children).replace(/\s+/g, " ").trim() : "";
    const body = this.blocks(el.children.filter((c) => c !== caption));
    const only = body.length === 1 ? body[0] : undefined;
    if (only?.type === "image") only.attrs = { ...only.attrs, ...side(el) };
    if (captionText && only && (only.type === "image" || only.type === "embed")) {
      only.attrs = { ...only.attrs, [only.type === "image" ? "caption" : "title"]: captionText };
      return [only];
    }
    return captionText
      ? [...body, { type: "paragraph", content: [{ type: "text", text: captionText }] }]
      : body;
  }

  private table(el: Element): PMNode[] {
    const rows: PMNode[] = [];
    const walk = (nodes: ChildNode[]) => {
      for (const n of nodes) {
        if (!isTag(n)) continue;
        if (n.name === "tr") {
          const cells = n.children
            .filter((c): c is Element => isTag(c) && (c.name === "td" || c.name === "th"))
            .map((cell) => ({
              type: cell.name === "th" ? "tableHeader" : "tableCell",
              // Markdown tables hold one line per cell, so a cell keeps its text and inline marks only.
              content: [
                {
                  type: "paragraph",
                  content: this.trim(this.flat(this.inline(cell.children, []))),
                },
              ],
            }));
          if (cells.length) rows.push({ type: "tableRow", content: cells });
        } else if (n.name !== "table") {
          walk(n.children);
        }
      }
    };
    walk(el.children);
    return rows.length ? [{ type: "table", content: rows }] : [];
  }

  inline(nodes: ChildNode[], marks: PMMark[]): PMNode[] {
    const out: PMNode[] = [];
    for (const n of nodes) {
      if (isText(n)) {
        const text = n.data.replace(/\s+/g, " ");
        if (text) out.push(marks.length ? { type: "text", text, marks } : { type: "text", text });
        continue;
      }
      if (!isTag(n)) continue;
      const tag = n.name;
      // Hidden elements are UI states for scripts, not content.
      if (n.attribs.hidden !== undefined) continue;
      if (dropped.has(tag)) {
        this.ctx.warn(`Dropped a <${tag}> element.`);
        continue;
      }
      if (tag === "br") {
        out.push({ type: "hardBreak" });
        continue;
      }
      if (tag === "img") {
        const img = n.attribs.src ? this.ctx.image(n.attribs.src) : null;
        if (img) {
          const attrs: Record<string, unknown> = {
            src: img.src,
            alt: n.attribs.alt ?? "",
            ...side(n),
          };
          if (img.mediaId) attrs.mediaId = img.mediaId;
          out.push({ type: "image", attrs });
        }
        continue;
      }
      if (this.ctx.html && (tag === "audio" || tag === "video")) {
        out.push(...this.keep(n));
        continue;
      }
      if (tag === "iframe") {
        const src = n.attribs.src ?? "";
        const video = videoEmbed(src);
        if (video || /^https:\/\//.test(src)) {
          // Store the plain watch address; the theme picks the privacy-friendly player.
          const url =
            video?.provider === "youtube"
              ? `https://www.youtube.com/watch?v=${video.id}${video.start ? `&t=${video.start}s` : ""}`
              : src;
          if (this.inNote) {
            const text = n.attribs.title?.trim() || url;
            out.push({
              type: "text",
              text,
              marks: [...marks, { type: "link", attrs: { href: url } }],
            });
          } else {
            out.push({ type: "embed", attrs: { url } });
          }
        } else {
          this.ctx.warn("Dropped an embedded frame without a secure address.");
        }
        continue;
      }
      const ref = tag === "sup" ? this.footnoteRef(n) : undefined;
      if (ref) {
        out.push(ref);
        continue;
      }
      if (tag === "a") {
        if (classes(n).includes("footnote-backref") || n.attribs.rev === "footnote") continue;
        const href = n.attribs.href ? this.ctx.link(n.attribs.href) : "";
        const safe = /^(https?:|mailto:|tel:|\/|#)/i.test(href);
        out.push(
          ...this.inline(n.children, safe ? [...marks, { type: "link", attrs: { href } }] : marks),
        );
        continue;
      }
      const mark = markOf[tag];
      out.push(...this.inline(n.children, mark ? [...marks, mark] : marks));
    }
    return out;
  }

  /** `<sup><a href="#fn:3">3</a></sup>` pointing at a known footnote. */
  private footnoteRef(sup: Element): PMNode | undefined {
    const a = findTag(sup, "a");
    const target = a?.attribs.href?.startsWith("#") ? safeDecode(a.attribs.href.slice(1)) : "";
    const label = this.notes.get(target);
    return label ? { type: "footnoteRef", attrs: { label } } : undefined;
  }

  /** Split inline content into paragraphs, lifting images and embeds out as their own blocks. */
  private paragraphs(inline: PMNode[]): PMNode[] {
    const out: PMNode[] = [];
    let run: PMNode[] = [];
    const flush = () => {
      const content = this.trim(run);
      if (content.length) out.push({ type: "paragraph", content });
      run = [];
    };
    for (const n of inline) {
      if (lifted.has(n.type)) {
        flush();
        out.push(n);
      } else {
        run.push(n);
      }
    }
    flush();
    return out;
  }

  /** Images and embeds can't sit in a table cell; keep their place as plain text. */
  private flat(nodes: PMNode[]): PMNode[] {
    return nodes.flatMap((n) =>
      lifted.has(n.type) || n.type === "hardBreak" ? [{ type: "text", text: " " }] : [n],
    );
  }

  /** Normalize, then drop whitespace at the edges and around hard breaks. */
  private trim(nodes: PMNode[]): PMNode[] {
    const out = normalizeInline(nodes.map((n) => ({ ...n })));
    const edit = (i: number, fn: (t: string) => string) => {
      const n = out[i];
      if (n?.type === "text") n.text = fn(n.text ?? "");
    };
    edit(0, (t) => t.trimStart());
    edit(out.length - 1, (t) => t.trimEnd());
    out.forEach((n, i) => {
      if (n.type !== "hardBreak") return;
      edit(i - 1, (t) => t.trimEnd());
      edit(i + 1, (t) => t.trimStart());
    });
    // Collapse runs of spaces that met across element boundaries.
    for (let i = 1; i < out.length; i++) {
      const prev = out[i - 1];
      const cur = out[i];
      if (prev?.type === "text" && cur?.type === "text" && prev.text?.endsWith(" ")) {
        cur.text = (cur.text ?? "").replace(/^ +/, "");
      }
    }
    // Markdown can't put spaces just inside bold or a link, so keep them outside.
    const spaced = out.flatMap((n) => {
      if (n.type !== "text" || !n.marks?.length || n.marks.some((m) => m.type === "code"))
        return [n];
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(n.text ?? "") as RegExpExecArray;
      if (!m[2]) return [{ type: "text", text: n.text ?? "" }];
      return [
        { type: "text", text: m[1] ?? "" },
        { ...n, text: m[2] },
        { type: "text", text: m[3] ?? "" },
      ];
    });
    return normalizeInline(linkifyInline(normalizeInline(spaced)));
  }
}

function findTag(el: Element, name: string): Element | undefined {
  for (const c of el.children) {
    if (!isTag(c)) continue;
    if (c.name === name) return c;
    const deeper = findTag(c, name);
    if (deeper) return deeper;
  }
  return undefined;
}

function textOf(nodes: ChildNode[]): string {
  return nodes
    .map((n) =>
      isText(n) ? n.data : isTag(n) ? (n.name === "br" ? "\n" : textOf(n.children)) : "",
    )
    .join("");
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
