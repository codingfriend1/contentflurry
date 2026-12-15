import MarkdownIt from "markdown-it";
import footnotePlugin from "markdown-it-footnote";
import { blockHtml } from "./html-blocks.ts";

// Agents and the simple admin editor write Markdown; content is stored as ProseMirror JSON (invariant 7).
// Node types: doc, paragraph, heading, bulletList, orderedList, listItem, blockquote, codeBlock,
// horizontalRule, image, embed, table, tableRow, tableHeader, tableCell, footnotes, footnote,
// legacyHtml; inline: text, hardBreak, footnoteRef.

export interface PMMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: PMMark[];
}

type Token = ReturnType<InstanceType<typeof MarkdownIt>["parse"]>[number];

/** The language of a fenced block that holds an HTML block, so Markdown can carry it both ways. */
const htmlFence = "html-block";

// HTML is off: raw HTML in Markdown is shown as text, never stored as markup. The one exception is a
// fenced `html-block`, which takes a permission to add and is cleaned whenever it's drawn.
const md = new MarkdownIt({ html: false, linkify: true, breaks: false }).use(footnotePlugin);

/** Outermost first. Keeping one order makes equal content compare equal, whatever its source. */
const markOrder = ["link", "bold", "italic", "strike", "underline", "code"];

/** A video page or player URL we can show as an embedded player, or null. */
export function videoEmbed(url: string): { provider: "youtube" | "vimeo"; id: string } | null {
  const yt =
    /^https:\/\/(?:www\.)?(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{6,20})(?:[?&#][^\s]*)?$/.exec(
      url,
    );
  if (yt) return { provider: "youtube", id: yt[1] as string };
  const vimeo = /^https:\/\/(?:player\.)?vimeo\.com\/(?:video\/)?(\d{4,12})(?:[?#][^\s]*)?$/.exec(
    url,
  );
  return vimeo ? { provider: "vimeo", id: vimeo[1] as string } : null;
}

const mediaSrc = /^\/media\/([0-9a-f-]{36})\//;

/** Sort marks, merge neighbouring text with the same marks and drop empty text. */
export function normalizeInline(nodes: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const node of nodes) {
    if (node.type !== "text") {
      out.push(node);
      continue;
    }
    if (!node.text) continue;
    const marks = [...(node.marks ?? [])].sort(
      (a, b) => markOrder.indexOf(a.type) - markOrder.indexOf(b.type),
    );
    const prev = out[out.length - 1];
    if (prev?.type === "text" && JSON.stringify(prev.marks ?? []) === JSON.stringify(marks)) {
      prev.text += node.text;
      continue;
    }
    out.push(
      marks.length ? { type: "text", text: node.text, marks } : { type: "text", text: node.text },
    );
  }
  return out;
}

/**
 * Turn bare web addresses in text into links, exactly as the Markdown parser would. Content from
 * elsewhere (an import) goes through this so that saving it as Markdown doesn't change it.
 */
export function linkifyInline(nodes: PMNode[]): PMNode[] {
  return nodes.flatMap((node) => {
    const text = node.text ?? "";
    const marks = node.marks ?? [];
    if (
      node.type !== "text" ||
      marks.some((m) => m.type === "link" || m.type === "code") ||
      !md.linkify.test(text)
    ) {
      return [node];
    }
    const out: PMNode[] = [];
    let last = 0;
    const piece = (t: string, extra: PMMark[] = []) => {
      if (!t) return;
      const all = [...extra, ...marks];
      out.push(all.length ? { type: "text", text: t, marks: all } : { type: "text", text: t });
    };
    for (const match of md.linkify.match(text) ?? []) {
      const href = md.normalizeLink(match.url);
      if (!md.validateLink(href)) continue;
      const shown = match.schema
        ? md.normalizeLinkText(match.text)
        : md.normalizeLinkText(`http://${match.text}`).replace(/^http:\/\//, "");
      piece(text.slice(last, match.index));
      piece(shown, [{ type: "link", attrs: { href } }]);
      last = match.lastIndex;
    }
    piece(text.slice(last));
    return normalizeInline(out);
  });
}

const blockOpen: Record<string, (t: Token) => PMNode> = {
  paragraph_open: () => ({ type: "paragraph", content: [] }),
  heading_open: (t) => ({
    type: "heading",
    attrs: { level: Math.max(2, Number(t.tag.slice(1))) },
    content: [],
  }),
  bullet_list_open: () => ({ type: "bulletList", content: [] }),
  ordered_list_open: (t) => {
    const start = Number(t.attrGet("start") ?? 1);
    return start === 1
      ? { type: "orderedList", content: [] }
      : { type: "orderedList", attrs: { start }, content: [] };
  },
  list_item_open: () => ({ type: "listItem", content: [] }),
  blockquote_open: () => ({ type: "blockquote", content: [] }),
  table_open: () => ({ type: "table", content: [] }),
  tr_open: () => ({ type: "tableRow", content: [] }),
  th_open: () => ({ type: "tableHeader", content: [] }),
  td_open: () => ({ type: "tableCell", content: [] }),
  footnote_block_open: () => ({ type: "footnotes", content: [] }),
  footnote_open: (t) => ({ type: "footnote", attrs: { label: footnoteLabel(t) }, content: [] }),
};

function footnoteLabel(t: Token): string {
  const meta = t.meta as { id: number; label?: string };
  return meta.label ?? String(meta.id + 1);
}

function inline(tokens: Token[]): PMNode[] {
  const out: PMNode[] = [];
  const marks: PMMark[] = [];
  const push = (text: string) => {
    out.push(
      marks.length
        ? { type: "text", text, marks: marks.map((m) => ({ ...m })) }
        : { type: "text", text },
    );
  };
  for (const t of tokens) {
    switch (t.type) {
      case "text":
        push(t.content);
        break;
      case "code_inline":
        out.push({ type: "text", text: t.content, marks: [...marks, { type: "code" }] });
        break;
      case "softbreak":
        push(" ");
        break;
      case "hardbreak":
        out.push({ type: "hardBreak" });
        break;
      case "strong_open":
        marks.push({ type: "bold" });
        break;
      case "em_open":
        marks.push({ type: "italic" });
        break;
      case "s_open":
        marks.push({ type: "strike" });
        break;
      case "link_open":
        marks.push({ type: "link", attrs: { href: t.attrGet("href") ?? "" } });
        break;
      case "strong_close":
      case "em_close":
      case "s_close":
      case "link_close":
        marks.pop();
        break;
      case "image": {
        const src = String(t.attrGet("src") ?? "");
        const attrs: Record<string, unknown> = { src, alt: t.content };
        const title = t.attrGet("title");
        // Markdown image titles hold captions.
        if (title) attrs.caption = title;
        const media = mediaSrc.exec(src);
        if (media) attrs.mediaId = media[1];
        out.push({ type: "image", attrs });
        break;
      }
      case "footnote_ref":
        out.push({ type: "footnoteRef", attrs: { label: footnoteLabel(t) } });
        break;
      default:
        if (t.content) push(t.content);
    }
  }
  return normalizeInline(out);
}

export function markdownToDoc(markdown: string): PMNode {
  const root: PMNode = { type: "doc", content: [] };
  const stack: PMNode[] = [root];
  const top = () => stack[stack.length - 1] as PMNode;
  for (const t of md.parse(markdown, {})) {
    const open = blockOpen[t.type];
    if (open) {
      const node = open(t);
      top().content?.push(node);
      stack.push(node);
    } else if (t.type.endsWith("_close") && blockOpen[t.type.replace(/_close$/, "_open")]) {
      stack.pop();
    } else if (t.type === "inline") {
      const kids = inline(t.children ?? []);
      const parent = top();
      if (parent.type === "tableHeader" || parent.type === "tableCell") {
        parent.content?.push({ type: "paragraph", content: kids });
      } else if (parent.type === "paragraph" && kids.length === 1 && kids[0]?.type === "image") {
        // An image alone in a paragraph becomes a block image, like editors do.
        parent.type = "image";
        parent.attrs = kids[0].attrs ?? {};
        delete parent.content;
      } else if (parent.type === "paragraph" && isEmbedLink(kids)) {
        // A video link alone on its line becomes an embedded player.
        parent.type = "embed";
        parent.attrs = { url: kids[0]?.text };
        delete parent.content;
      } else {
        parent.content?.push(...kids);
      }
    } else if (t.type === "fence" && t.info.trim() === htmlFence) {
      const html = t.content.trim();
      if (html) top().content?.push({ type: "legacyHtml", attrs: { html } });
    } else if (t.type === "fence" || t.type === "code_block") {
      top().content?.push({
        type: "codeBlock",
        attrs: { language: t.info.trim() || null },
        content: t.content ? [{ type: "text", text: t.content.replace(/\n$/, "") }] : [],
      });
    } else if (t.type === "hr") {
      top().content?.push({ type: "horizontalRule" });
    }
  }
  // Tight lists give list items bare inline content; ProseMirror expects a paragraph.
  const fix = (n: PMNode) => {
    if (n.type === "listItem" && n.content?.some((c) => c.type === "text")) {
      n.content = [{ type: "paragraph", content: n.content }];
    }
    n.content?.forEach(fix);
  };
  fix(root);
  return root;
}

function isEmbedLink(kids: PMNode[]): boolean {
  const only = kids[0];
  if (kids.length !== 1 || only?.type !== "text" || only.marks?.length !== 1) return false;
  const mark = only.marks[0];
  return (
    mark?.type === "link" && mark.attrs?.href === only.text && videoEmbed(only.text ?? "") !== null
  );
}

// ---------- ProseMirror → Markdown ----------

function escapeText(text: string): string {
  return text.replace(/[\\`*_[\]<>|~]/g, "\\$&").replace(/&(?=#?\w+;)/g, "\\&");
}

/** Characters at the start of a line that Markdown would read as a block marker. */
function escapeLineStarts(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line.replace(/^(\s*)([#>+=-])/, "$1\\$2").replace(/^(\s*)(\d+)([.)])/, "$1$2\\$3"),
    )
    .join("\n");
}

const markKey = (m: PMMark) => `${m.type}:${JSON.stringify(m.attrs ?? {})}`;

function wrap(inner: string, open: string, close = open): string {
  // Delimiters must touch text: `** a**` is not bold in Markdown.
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner) as RegExpExecArray;
  return m[2] ? `${m[1]}${open}${m[2]}${close}${m[3]}` : inner;
}

function inlineToMarkdown(nodes: PMNode[] = [], applied: string[] = []): string {
  let out = "";
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i] as PMNode;
    const mark = (node.marks ?? []).find((m) => !applied.includes(markKey(m)));
    if (!mark) {
      out += leafToMarkdown(node);
      i++;
      continue;
    }
    // Wrap the whole run that shares this mark once, so `[a **b**](x)` stays one link.
    const key = markKey(mark);
    let j = i;
    while (j < nodes.length && (nodes[j]?.marks ?? []).some((m) => markKey(m) === key)) j++;
    const run = nodes.slice(i, j);
    if (mark.type === "code") {
      const text = run.map((n) => n.text ?? "").join("");
      const fence = text.includes("`") ? "``" : "`";
      out += fence === "``" ? `\`\` ${text} \`\`` : `\`${text}\``;
    } else {
      const inner = inlineToMarkdown(run, [...applied, key]);
      if (mark.type === "bold") out += wrap(inner, "**");
      else if (mark.type === "italic") out += wrap(inner, "*");
      else if (mark.type === "strike") out += wrap(inner, "~~");
      else if (mark.type === "link")
        out += `[${inner}](${String(mark.attrs?.href ?? "").replace(/[()\s]/g, encodeURIComponent)})`;
      // Underline has no Markdown form; the text is kept.
      else out += inner;
    }
    i = j;
  }
  return out;
}

function leafToMarkdown(n: PMNode): string {
  switch (n.type) {
    case "text":
      return escapeText(n.text ?? "");
    case "hardBreak":
      return "\\\n";
    case "footnoteRef":
      return `[^${String(n.attrs?.label ?? "")}]`;
    case "image": {
      const caption = n.attrs?.caption ? ` "${String(n.attrs.caption).replace(/"/g, '\\"')}"` : "";
      const src = String(n.attrs?.src ?? "").replace(/[()\s]/g, encodeURIComponent);
      return `![${escapeText(String(n.attrs?.alt ?? ""))}](${src}${caption})`;
    }
    default:
      return inlineToMarkdown(n.content);
  }
}

function indent(text: string, first: string, rest: string): string {
  return text
    .split("\n")
    .map((line, i) => (i === 0 ? first + line : line ? rest + line : line))
    .join("\n");
}

function blocksToMarkdown(nodes: PMNode[] = []): string {
  return nodes.map(blockToMarkdown).join("\n\n");
}

function blockToMarkdown(n: PMNode): string {
  switch (n.type) {
    case "paragraph":
      return escapeLineStarts(inlineToMarkdown(n.content));
    case "heading":
      return `${"#".repeat(Number(n.attrs?.level ?? 2))} ${inlineToMarkdown(n.content)}`;
    case "bulletList":
    case "orderedList": {
      const start = Number(n.attrs?.start ?? 1);
      return (n.content ?? [])
        .map((li, i) => {
          const marker = n.type === "bulletList" ? "- " : `${start + i}. `;
          return indent(blocksToMarkdown(li.content), marker, " ".repeat(marker.length));
        })
        .join("\n");
    }
    case "blockquote":
      return blocksToMarkdown(n.content)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "codeBlock": {
      const text = (n.content ?? []).map((c) => c.text ?? "").join("");
      const fence = text.includes("```") ? "~~~~" : "```";
      return `${fence}${String(n.attrs?.language ?? "")}\n${text}\n${fence}`;
    }
    case "horizontalRule":
      return "---";
    case "image":
      return leafToMarkdown(n);
    case "embed":
      return `<${String(n.attrs?.url ?? "")}>`;
    case "table": {
      const rows = (n.content ?? []).map((row) =>
        (row.content ?? []).map((cell) =>
          (cell.content ?? []).map((c) => inlineToMarkdown(c.content)).join(" "),
        ),
      );
      const width = Math.max(...rows.map((r) => r.length), 1);
      const line = (cells: string[]) =>
        `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
      const [head = [], ...body] = rows;
      return [line(head), line(Array(width).fill("---")), ...body.map(line)].join("\n");
    }
    case "footnotes":
      return (n.content ?? [])
        .map((fn) =>
          indent(blocksToMarkdown(fn.content), `[^${String(fn.attrs?.label ?? "")}]: `, "    "),
        )
        .join("\n");
    case "legacyHtml": {
      const html = blockHtml(n);
      // Longer than any run of backticks inside, so the HTML can't end the fence early.
      const longest = Math.max(2, ...[...html.matchAll(/`+/g)].map((m) => m[0].length));
      const fence = "`".repeat(longest + 1);
      return `${fence}${htmlFence}\n${html}\n${fence}`;
    }
    default:
      return inlineToMarkdown(n.content);
  }
}

export function docToMarkdown(doc: unknown): string {
  const root = doc as PMNode | null;
  return blocksToMarkdown(root?.content);
}
