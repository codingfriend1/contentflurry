import type { ComponentChildren, VNode } from "preact";

// Runs inside the theme sandbox: no Node APIs, no imports beyond preact.

export interface DocData {
  id: string;
  type: string;
  slug: string | null;
  url: string | null;
  data: Record<string, unknown>;
}

export interface QueryOptions {
  where?: Record<string, string | number | boolean>;
  orderBy?: [string, "asc" | "desc"];
  limit?: number;
}

export interface RenderContext {
  path: string;
  locale: string;
  /** Fixed for the whole render; themes can't read the real clock. */
  now: string;
  site: Record<string, unknown>;
  query(type: string, options?: QueryOptions): DocData[];
  get(id: string): DocData | null;
  bySlug(type: string, slug: string): DocData | null;
}

export interface LayoutProps {
  ctx: RenderContext;
  doc: DocData | null;
}

export type Layout = (props: LayoutProps) => VNode | Promise<VNode>;

export interface DocumentProps {
  ctx: RenderContext;
  title: string;
  description?: string;
  children: ComponentChildren;
}

export interface Theme {
  Document: (props: DocumentProps) => VNode;
  /** By content type, plus `home`, `notFound` and an optional `default` for types without their own layout. */
  layouts: Partial<Record<string, Layout>> & { home: Layout; notFound: Layout };
  /** Title for the <title> tag. */
  title?: (doc: DocData | null, ctx: RenderContext) => string;
}

export function defineTheme(theme: Theme): Theme {
  return theme;
}

interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

const safeHref = (href: unknown): string | undefined =>
  typeof href === "string" && /^(https?:|mailto:|tel:|\/|#)/i.test(href) ? href : undefined;

function renderText(node: PMNode): ComponentChildren {
  let out: ComponentChildren = node.text ?? "";
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case "bold":
        out = <strong>{out}</strong>;
        break;
      case "italic":
        out = <em>{out}</em>;
        break;
      case "underline":
        out = <u>{out}</u>;
        break;
      case "strike":
        out = <s>{out}</s>;
        break;
      case "code":
        out = <code>{out}</code>;
        break;
      case "link": {
        const href = safeHref(mark.attrs?.href);
        // An unsafe link keeps its text but loses the link.
        out = href ? <a href={href}>{out}</a> : <span>{out}</span>;
        break;
      }
    }
  }
  return out;
}

function renderNode(node: PMNode, key: number): ComponentChildren {
  const kids = (node.content ?? []).map(renderNode);
  const a = node.attrs ?? {};
  switch (node.type) {
    case "text":
      return renderText(node);
    case "paragraph":
      return <p key={key}>{kids}</p>;
    case "heading": {
      const level = Math.min(Math.max(Number(a.level) || 2, 2), 6);
      const H = `h${level}` as "h2";
      return <H key={key}>{kids}</H>;
    }
    case "bulletList":
      return <ul key={key}>{kids}</ul>;
    case "orderedList":
      return <ol key={key}>{kids}</ol>;
    case "listItem":
      return <li key={key}>{kids}</li>;
    case "blockquote":
      return <blockquote key={key}>{kids}</blockquote>;
    case "codeBlock":
      return (
        <pre key={key}>
          <code>{kids}</code>
        </pre>
      );
    case "horizontalRule":
      return <hr key={key} />;
    case "hardBreak":
      return <br key={key} />;
    case "image":
      return (
        <figure key={key}>
          <img src={safeHref(a.src)} alt={String(a.alt ?? "")} loading="lazy" />
          {a.caption ? <figcaption>{String(a.caption)}</figcaption> : null}
        </figure>
      );
    case "embed": {
      const href = safeHref(a.url);
      return href ? (
        <div key={key} class="embed">
          <a href={href}>{String(a.title ?? a.url)}</a>
        </div>
      ) : null;
    }
    case "legacyHtml":
      // Core sanitizes legacy HTML before it reaches the sandbox and sets `sanitizedHtml`.
      return typeof a.sanitizedHtml === "string" ? (
        <div key={key} class="legacy-html" dangerouslySetInnerHTML={{ __html: a.sanitizedHtml }} />
      ) : null;
    default:
      return kids.length ? <div key={key}>{kids}</div> : null;
  }
}

export function RichText({ value }: { value: unknown }): VNode | null {
  const doc = value as PMNode | null | undefined;
  if (doc?.type !== "doc") return null;
  return <div class="rich-text">{(doc.content ?? []).map(renderNode)}</div>;
}

/** Plain text of a rich text value, for excerpts. */
export function plainText(value: unknown, max = Number.POSITIVE_INFINITY): string {
  const parts: string[] = [];
  const walk = (n: PMNode) => {
    if (n.text) parts.push(n.text);
    for (const c of n.content ?? []) walk(c);
    if (n.type === "paragraph" || n.type === "heading") parts.push(" ");
  };
  if (value && typeof value === "object") walk(value as PMNode);
  const text = parts.join("").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")}…` : text;
}

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "March 4, 2026". The sandbox has no Intl, so English dates are built by hand for now. */
export function formatDate(iso: unknown): string {
  if (typeof iso !== "string") return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}
