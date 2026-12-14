import MarkdownIt from "markdown-it";

// Agents and the simple admin editor write Markdown; content is stored as ProseMirror JSON (invariant 7).

export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

type Token = ReturnType<InstanceType<typeof MarkdownIt>["parse"]>[number];

// HTML is off: raw HTML in Markdown is shown as text, never stored as markup.
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

const blockOpen: Record<string, (t: Token) => PMNode> = {
  paragraph_open: () => ({ type: "paragraph", content: [] }),
  heading_open: (t) => ({
    type: "heading",
    attrs: { level: Math.max(2, Number(t.tag.slice(1))) },
    content: [],
  }),
  bullet_list_open: () => ({ type: "bulletList", content: [] }),
  ordered_list_open: () => ({ type: "orderedList", content: [] }),
  list_item_open: () => ({ type: "listItem", content: [] }),
  blockquote_open: () => ({ type: "blockquote", content: [] }),
};

function inline(tokens: Token[]): PMNode[] {
  const out: PMNode[] = [];
  const marks: { type: string; attrs?: Record<string, unknown> }[] = [];
  const push = (text: string) => {
    if (!text) return;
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
      case "image":
        out.push({ type: "image", attrs: { src: t.attrGet("src") ?? "", alt: t.content } });
        break;
      default:
        if (t.content) push(t.content);
    }
  }
  return out;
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
    } else if (t.type.endsWith("_close")) {
      stack.pop();
    } else if (t.type === "inline") {
      const kids = inline(t.children ?? []);
      const parent = top();
      // An image alone in a paragraph becomes a block image, like editors do.
      if (parent.type === "paragraph" && kids.length === 1 && kids[0]?.type === "image") {
        parent.type = "image";
        parent.attrs = kids[0].attrs ?? {};
        delete parent.content;
      } else {
        parent.content?.push(...kids);
      }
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

function inlineToMarkdown(nodes: PMNode[] = []): string {
  return nodes
    .map((n) => {
      if (n.type === "hardBreak") return "  \n";
      if (n.type === "image")
        return `![${String(n.attrs?.alt ?? "")}](${String(n.attrs?.src ?? "")})`;
      let text = n.text ?? "";
      for (const m of n.marks ?? []) {
        if (m.type === "bold") text = `**${text}**`;
        else if (m.type === "italic") text = `*${text}*`;
        else if (m.type === "strike") text = `~~${text}~~`;
        else if (m.type === "code") text = `\`${text}\``;
        else if (m.type === "link") text = `[${text}](${String(m.attrs?.href ?? "")})`;
      }
      return text;
    })
    .join("");
}

function blockToMarkdown(n: PMNode, prefix = ""): string {
  switch (n.type) {
    case "paragraph":
      return prefix + inlineToMarkdown(n.content);
    case "heading":
      return `${"#".repeat(Number(n.attrs?.level ?? 2))} ${inlineToMarkdown(n.content)}`;
    case "bulletList":
    case "orderedList":
      return (n.content ?? [])
        .map((li, i) =>
          (li.content ?? [])
            .map((c, j) =>
              blockToMarkdown(c, j === 0 ? (n.type === "bulletList" ? "- " : `${i + 1}. `) : "   "),
            )
            .join("\n"),
        )
        .join("\n");
    case "blockquote":
      return (n.content ?? []).map((c) => `> ${blockToMarkdown(c)}`).join("\n>\n");
    case "codeBlock":
      return `\`\`\`${String(n.attrs?.language ?? "")}\n${inlineToMarkdown(n.content)}\n\`\`\``;
    case "horizontalRule":
      return "---";
    case "image":
      return inlineToMarkdown([n]);
    case "legacyHtml":
      return `<!-- legacy HTML block (${String(n.attrs?.source ?? "imported")}); edit it in the admin -->`;
    default:
      return inlineToMarkdown(n.content);
  }
}

export function docToMarkdown(doc: unknown): string {
  const root = doc as PMNode | null;
  return (root?.content ?? []).map((n) => blockToMarkdown(n)).join("\n\n");
}
