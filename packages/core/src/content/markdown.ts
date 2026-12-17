import { videoEmbed } from "@contentflurry/schema/video";
import MarkdownIt from "markdown-it";
import footnotePlugin from "markdown-it-footnote";
import { blockHtml } from "./html-blocks.ts";

// Agents and the simple admin editor write Markdown; content is stored as ProseMirror JSON (invariant 7).
// Node types: doc, paragraph, heading, bulletList, orderedList, listItem, blockquote, codeBlock,
// horizontalRule, image, embed, table, tableRow, tableHeader, tableCell, footnotes, footnote,
// legacyHtml, callout, banner, features, feature, themeBlock, button, plugin; inline: text, hardBreak, footnoteRef.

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

// What another system kept may mix in HTML, and indents its paragraphs without meaning code.
const foreign = new MarkdownIt({ html: true, linkify: true }).use(footnotePlugin).disable("code");

/**
 * Markdown from another system as HTML, with any HTML in it as it was. It isn't cleaned, so it's only
 * for reading into a document, never for showing.
 */
export const foreignMarkdownToHtml = (markdown: string): string => foreign.render(markdown);

/**
 * Blocks made of other blocks, written between `::: callout` and `:::` (D-123). Any other name is a
 * block of some theme's own (D-136).
 */
const sections = /^(:{3,})[ \t]*(?:callout[ \t]+(tip|warning)|([a-z][a-z0-9-]{0,39}))[ \t]*$/;
const coreSections = new Set(["callout", "banner", "features"]);

// Not a library: a line of colons closes the nearest one opened with as many, so blocks can be nested
// and a code sample full of colons can't end one early. One that's never closed stays plain text.
md.block.ruler.before(
  "fence",
  "section",
  (state, startLine, endLine, silent) => {
    const lineAt = (n: number) =>
      state.src.slice((state.bMarks[n] ?? 0) + (state.tShift[n] ?? 0), state.eMarks[n]);
    if ((state.sCount[startLine] ?? 0) - state.blkIndent >= 4) return false;
    const open = sections.exec(lineAt(startLine));
    if (!open) return false;
    const [, colons = "", tone, name = "callout"] = open;
    // Lines already known to open something that's never closed, so a text full of them isn't read
    // to the end again for each one.
    const env = state.env as { unclosed?: Set<string> };
    env.unclosed ??= new Set();
    if (env.unclosed.has(`${startLine}-${endLine}`)) return false;
    const opened = [startLine];
    let end = startLine;
    while (opened.length && ++end < endLine) {
      const line = lineAt(end).trimEnd();
      if (line && (state.sCount[end] ?? 0) < state.blkIndent) break;
      if (line === colons) opened.pop();
      else if (sections.exec(line)?.[1] === colons) opened.push(end);
    }
    if (opened.length) {
      for (const line of opened) env.unclosed.add(`${line}-${endLine}`);
      return false;
    }
    if (silent) return true;
    const { parentType, lineMax } = state;
    state.lineMax = end;
    const token = state.push("section_open", "div", 1);
    token.info = name;
    token.block = true;
    token.map = [startLine, end];
    if (tone) token.attrSet("tone", tone);
    state.md.block.tokenize(state, startLine + 1, end);
    state.push("section_close", "div", -1);
    state.parentType = parentType;
    state.lineMax = lineMax;
    state.line = end + 1;
    return true;
  },
  { alt: ["paragraph", "reference", "blockquote", "list"] },
);

/** Something a plugin shows, on its own line: `::plugin contact`, or `::plugin shop/cart` for one of several. */
const pluginLine = /^::plugin[ \t]+([a-z][a-z0-9-]{0,39})(?:\/([a-z][a-z0-9.-]{0,39}))?[ \t]*$/;

md.block.ruler.before(
  "fence",
  "plugin",
  (state, startLine, _endLine, silent) => {
    if ((state.sCount[startLine] ?? 0) - state.blkIndent >= 4) return false;
    const start = (state.bMarks[startLine] ?? 0) + (state.tShift[startLine] ?? 0);
    const line = pluginLine.exec(state.src.slice(start, state.eMarks[startLine]));
    if (!line) return false;
    if (silent) return true;
    const token = state.push("plugin", "", 0);
    token.map = [startLine, startLine + 1];
    token.attrSet("plugin", line[1] ?? "");
    if (line[2]) token.attrSet("piece", line[2]);
    state.line = startLine + 1;
    return true;
  },
  { alt: ["paragraph", "reference", "blockquote", "list"] },
);

/** Written after a link alone on its line to make it a button. */
const buttonMark = "{.button}";

/** Where an image goes and how wide it is, such as `![…](…){.right .small}`. Without it, it's on its own line, at full width. */
const imageMark = /^\{(?:\.(left|right))?(?: ?\.(small|medium|large))?\}\s*$/;

function placeOf(text = ""): { align?: string; size?: string } | null {
  const [, align, size] = imageMark.exec(text) ?? [];
  return align || size ? { ...(align ? { align } : {}), ...(size ? { size } : {}) } : null;
}

/** Outermost first. Keeping one order makes equal content compare equal, whatever its source. */
const markOrder = ["link", "bold", "italic", "strike", "underline", "code"];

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
  section_open: (t) => {
    if (!coreSections.has(t.info))
      return { type: "themeBlock", attrs: { name: t.info }, content: [] };
    const tone = t.attrGet("tone");
    return { type: t.info, ...(tone ? { attrs: { tone } } : {}), content: [] };
  },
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
      } else if (
        parent.type === "paragraph" &&
        kids.length === 2 &&
        kids[0]?.type === "image" &&
        kids[1]?.type === "text" &&
        !kids[1].marks?.length &&
        /\)\{[^{}]*\}\s*$/.test(t.content) &&
        placeOf(kids[1].text)
      ) {
        parent.type = "image";
        parent.attrs = { ...kids[0].attrs, ...placeOf(kids[1].text) };
        delete parent.content;
      } else if (parent.type === "paragraph" && buttonOf(t.content, kids)) {
        const button = buttonOf(t.content, kids) as PMNode;
        parent.type = "button";
        if (button.attrs) parent.attrs = button.attrs;
        parent.content = button.content ?? [];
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
    } else if (t.type === "plugin") {
      top().content?.push({ type: "plugin", attrs: Object.fromEntries(t.attrs ?? []) });
    } else if (t.type === "hr") {
      top().content?.push({ type: "horizontalRule" });
    }
  }
  // Tight lists give list items bare inline content; ProseMirror expects a paragraph.
  const fix = (n: PMNode) => {
    if (n.type === "listItem" && n.content?.some((c) => c.type === "text")) {
      n.content = [{ type: "paragraph", content: n.content }];
    }
    if (n.type === "features") n.content = featuresOf(n.content ?? []);
    n.content?.forEach(fix);
  };
  fix(root);
  return root;
}

/** Each heading in a row of features starts the next one. */
function featuresOf(blocks: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const block of blocks) {
    if (block.type === "heading" || !out.length) out.push({ type: "feature", content: [] });
    out.at(-1)?.content?.push(block);
  }
  return out;
}

/** `[Read more](/about){.button}`. `source` is as it was typed, where an escaped `\{` still shows. */
function buttonOf(source: string, kids: PMNode[]): PMNode | null {
  if (!/\)\{\.button\}\s*$/.test(source)) return null;
  const label = kids.slice(0, -1);
  const linkOf = (n?: PMNode) => n?.marks?.find((m) => m.type === "link")?.attrs?.href;
  const empty = /^\[\]\(([^()\s]*)\)\{\.button\}\s*$/.exec(source);
  const href = empty ? empty[1] : linkOf(label[0]);
  if (kids.at(-1)?.text !== buttonMark || typeof href !== "string") return null;
  if (label.some((n) => n.type !== "text" || linkOf(n) !== href)) return null;
  const text = label.map((n) => n.text ?? "").join("");
  return {
    type: "button",
    ...(href ? { attrs: { href } } : {}),
    content: text ? [{ type: "text", text }] : [],
  };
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
      line
        .replace(/^(\s*)([#>+=-]|:::|::plugin)/, "$1\\$2")
        .replace(/^(\s*)(\d+)([.)])/, "$1$2\\$3"),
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

const textOf = (n: PMNode): string => n.text ?? (n.content ?? []).map(textOf).join("");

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
      return escapeLineStarts(inlineToMarkdown(n.content)).replace(
        /\)\{(?=(?:\.button|(?:\.(?:left|right))?(?: ?\.(?:small|medium|large))?)\}\s*$)/,
        ")\\{",
      );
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
    case "callout":
    case "banner":
    case "features":
    case "themeBlock": {
      const blocks =
        n.type === "features" ? (n.content ?? []).flatMap((f) => f.content ?? []) : n.content;
      const inner = blocksToMarkdown(blocks);
      // Longer than any run of colons inside, so nothing in it can close it early.
      const longest = Math.max(2, ...[...inner.matchAll(/:+/g)].map((m) => m[0].length));
      const colons = ":".repeat(longest + 1);
      const tone = n.type === "callout" && n.attrs?.tone ? ` ${String(n.attrs.tone)}` : "";
      const name = n.type === "themeBlock" ? String(n.attrs?.name) : n.type;
      return `${colons} ${name}${tone}\n${inner}\n${colons}`;
    }
    case "button": {
      const href = String(n.attrs?.href ?? "").replace(/[()\s]/g, encodeURIComponent);
      return `[${escapeText(textOf(n).trim())}](${href})${buttonMark}`;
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
    case "plugin":
      return `::plugin ${[n.attrs?.plugin, n.attrs?.piece].filter(Boolean).join("/")}`;
    case "horizontalRule":
      return "---";
    case "image": {
      const place = ["align", "size"].flatMap((k) => (n.attrs?.[k] ? [`.${n.attrs[k]}`] : []));
      const mark = `{${place.join(" ")}}`;
      return leafToMarkdown(n) + (placeOf(mark) ? mark : "");
    }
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
