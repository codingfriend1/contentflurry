import { blockHtml, cleanHtml, type PMNode } from "@contentflurry/core";
import { videoEmbed } from "@contentflurry/schema/video";

// Formatted text as WordPress's editor saves it: HTML with a comment around each block. The HTML has to
// be what that editor would write itself, or it says the block has a mistake in it.

export interface BlockContext {
  /** The address something on this site has once it's there. */
  image(src: string): string;
  link(href: string): string;
  warn(message: string): void;
}

export interface WordPressText {
  html: string;
  /** WordPress keeps these beside the text, in a field called `footnotes`. */
  footnotes: { id: string; content: string }[];
}

export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const safe = (href: unknown): string =>
  typeof href === "string" && /^(https?:|mailto:|tel:|\/|#)/i.test(href) ? href : "";

/** What's in the comment before a block. A few signs would end the comment, or the HTML around it. */
const about = (attrs: Record<string, unknown>): string =>
  Object.keys(attrs).length
    ? ` ${JSON.stringify(attrs)
        .replaceAll("--", "\\u002d\\u002d")
        .replaceAll("<", "\\u003c")
        .replaceAll(">", "\\u003e")
        .replaceAll("&", "\\u0026")}`
    : "";
const block = (name: string, attrs: Record<string, unknown>, html: string): string =>
  `<!-- wp:${name}${about(attrs)} -->\n${html}\n<!-- /wp:${name} -->`;

const imageWidths: Record<string, string> = { small: "256px", medium: "384px", large: "544px" };
const tags: Record<string, string> = {
  bold: "strong",
  italic: "em",
  underline: "u",
  strike: "s",
  code: "code",
};

const textOf = (node: PMNode): string => node.text ?? (node.content ?? []).map(textOf).join("");
const slugOf = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "section";

export function docToBlocks(doc: PMNode, ctx: BlockContext): WordPressText {
  const notes = new Map<string, { id: string; n: number }>();
  const footnotes: WordPressText["footnotes"] = [];
  const headings = new Set<string>();
  const cited = new Set<string>();

  const inline = (nodes: readonly PMNode[] = []): string =>
    nodes
      .map((n) => {
        if (n.type === "hardBreak") return "<br>";
        if (n.type === "footnoteRef") {
          const label = String(n.attrs?.label ?? "");
          const note = notes.get(label);
          if (!note) return "";
          // Only the first one is what the footnote links back to.
          const back = cited.has(label) ? "" : ` id="${note.id}-link"`;
          cited.add(label);
          return `<sup data-fn="${note.id}" class="fn"><a href="#${note.id}"${back}>${note.n}</a></sup>`;
        }
        let html = escapeHtml(n.text ?? "");
        for (const { type, attrs } of n.marks ?? []) {
          const href = type === "link" ? safe(attrs?.href) : "";
          if (href) html = `<a href="${escapeHtml(ctx.link(href))}">${html}</a>`;
          else if (tags[type]) html = `<${tags[type]}>${html}</${tags[type]}>`;
        }
        return html;
      })
      .join("");

  /** What a list item, a table cell or a footnote says, as one run of text. */
  const lines = (nodes: readonly PMNode[] = []): string =>
    nodes
      .map((n) => (n.type === "paragraph" ? inline(n.content) : escapeHtml(textOf(n))))
      .join("<br><br>");

  const list = (n: PMNode): string => {
    const ordered = n.type === "orderedList";
    const start = Number(n.attrs?.start) > 1 ? Number(n.attrs?.start) : 0;
    const items = (n.content ?? []).map((item) => {
      const kids = item.content ?? [];
      const inside = kids.filter((k) => k.type !== "paragraph").map(list);
      const said = lines(kids.filter((k) => k.type === "paragraph"));
      return block("list-item", {}, `<li>${said}${inside.join("")}</li>`);
    });
    const tag = ordered ? "ol" : "ul";
    return block(
      "list",
      { ...(ordered ? { ordered } : {}), ...(start ? { start } : {}) },
      `<${tag}${start ? ` start="${start}"` : ""} class="wp-block-list">${items.join("\n\n")}</${tag}>`,
    );
  };
  /** WordPress's own lists only hold text and other lists. */
  const plainList = (n: PMNode): boolean =>
    (n.content ?? []).every((item) => {
      const kids = item.content ?? [];
      const at = kids.findIndex((k) => k.type !== "paragraph");
      return at < 0 || kids.slice(at).every((k) => /List$/.test(k.type) && plainList(k));
    });

  const image = ({ attrs: a = {} }: PMNode): string => {
    const align = a.align === "left" || a.align === "right" ? a.align : "";
    const width = imageWidths[String(a.size)] ?? (align ? imageWidths.medium : "");
    const place = align || (width ? "center" : "");
    return block(
      "image",
      { ...(width ? { width } : {}), ...(place ? { align: place } : {}) },
      `<figure class="wp-block-image${place ? ` align${place}` : ""}${width ? " is-resized" : ""}"><img src="${escapeHtml(
        ctx.image(safe(a.src)),
      )}" alt="${escapeHtml(String(a.alt ?? ""))}"${width ? ` style="width:${width}"` : ""}/>${
        a.caption
          ? `<figcaption class="wp-element-caption">${escapeHtml(String(a.caption))}</figcaption>`
          : ""
      }</figure>`,
    );
  };

  const embed = ({ attrs: a = {} }: PMNode): string => {
    const url = safe(a.url);
    const video = videoEmbed(url);
    if (!video)
      return url
        ? block(
            "paragraph",
            {},
            `<p><a href="${escapeHtml(url)}">${escapeHtml(String(a.title ?? url))}</a></p>`,
          )
        : "";
    const shape = "wp-embed-aspect-16-9 wp-has-aspect-ratio";
    return block(
      "embed",
      {
        url,
        type: "video",
        providerNameSlug: video.provider,
        responsive: true,
        className: shape,
      },
      `<figure class="wp-block-embed is-type-video is-provider-${video.provider} wp-block-embed-${video.provider} ${shape}"><div class="wp-block-embed__wrapper">\n${escapeHtml(url)}\n</div></figure>`,
    );
  };

  const table = (n: PMNode): string => {
    const rows = (n.content ?? []).map((row) => {
      const cells = row.content ?? [];
      return {
        head: cells.length > 0 && cells.every((c) => c.type === "tableHeader"),
        html: `<tr>${cells
          .map((c) => {
            const tag = c.type === "tableHeader" ? "th" : "td";
            return `<${tag}>${lines(c.content)}</${tag}>`;
          })
          .join("")}</tr>`,
      };
    });
    const top = rows[0]?.head && rows.length > 1 ? rows.shift() : undefined;
    return block(
      "table",
      { hasFixedLayout: false },
      `<figure class="wp-block-table"><table>${top ? `<thead>${top.html}</thead>` : ""}<tbody>${rows
        .map((r) => r.html)
        .join("")}</tbody></table></figure>`,
    );
  };

  const group = (name: string, kids: readonly PMNode[] | undefined): string =>
    block(
      "group",
      { className: name },
      `<div class="wp-block-group ${name}">${blocks(kids)}</div>`,
    );

  const one = (n: PMNode): string => {
    const a = n.attrs ?? {};
    switch (n.type) {
      case "paragraph":
        return n.content?.length ? block("paragraph", {}, `<p>${inline(n.content)}</p>`) : "";
      case "heading": {
        const level = Math.min(Math.max(Number(a.level) || 2, 2), 6);
        const base = slugOf(textOf(n));
        let id = base;
        for (let i = 2; headings.has(id); i++) id = `${base}-${i}`;
        headings.add(id);
        return block(
          "heading",
          level === 2 ? {} : { level },
          `<h${level} class="wp-block-heading" id="${id}">${inline(n.content)}</h${level}>`,
        );
      }
      case "bulletList":
      case "orderedList":
        // Items with pictures or code in them become one item after another, so nothing is lost.
        return plainList(n) ? list(n) : blocks((n.content ?? []).flatMap((i) => i.content ?? []));
      case "blockquote":
        return block(
          "quote",
          {},
          `<blockquote class="wp-block-quote">${blocks(n.content)}</blockquote>`,
        );
      case "codeBlock":
        // A bracket would start one of WordPress's shortcodes.
        return block(
          "code",
          {},
          `<pre class="wp-block-code"><code>${escapeHtml(textOf(n)).replaceAll("[", "&#91;")}</code></pre>`,
        );
      case "horizontalRule":
        return block("separator", {}, '<hr class="wp-block-separator has-alpha-channel-opacity"/>');
      case "image":
        return image(n);
      case "embed":
        return embed(n);
      case "table":
        return table(n);
      case "footnotes":
        return footnotes.length ? "<!-- wp:footnotes /-->" : "";
      case "callout":
        return group(
          a.tone === "tip" || a.tone === "warning" ? `callout callout-${a.tone}` : "callout",
          n.content,
        );
      case "banner":
        return group("banner", n.content);
      case "features":
        return block(
          "columns",
          {},
          `<div class="wp-block-columns">${(n.content ?? [])
            .map((f) =>
              block("column", {}, `<div class="wp-block-column">${blocks(f.content)}</div>`),
            )
            .join("\n\n")}</div>`,
        );
      case "button": {
        const href = safe(a.href);
        return href && textOf(n).trim()
          ? block(
              "buttons",
              {},
              `<div class="wp-block-buttons">${block(
                "button",
                {},
                `<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="${escapeHtml(ctx.link(href))}">${inline(n.content)}</a></div>`,
              )}</div>`,
            )
          : "";
      }
      case "legacyHtml":
        return block("html", {}, cleanHtml(blockHtml(n), { image: ctx.image, link: ctx.link }));
      case "plugin":
        ctx.warn(`what the ${String(a.plugin ?? "")} plugin shows in the text stayed behind`);
        return "";
      default: {
        const name = /^[a-z][a-z0-9-]*$/.test(String(a.name)) ? `block-${a.name}` : "";
        return name ? group(name, n.content) : blocks(n.content);
      }
    }
  };
  const blocks = (nodes: readonly PMNode[] = []): string =>
    nodes.map(one).filter(Boolean).join("\n\n");

  for (const n of doc.content ?? [])
    if (n.type === "footnotes")
      for (const note of n.content ?? []) {
        const label = String(note.attrs?.label ?? "");
        const id = `fn-${slugOf(label)}-${notes.size + 1}`;
        notes.set(label, { id, n: notes.size + 1 });
      }
  for (const n of doc.content ?? [])
    if (n.type === "footnotes")
      for (const note of n.content ?? [])
        footnotes.push({
          id: notes.get(String(note.attrs?.label ?? ""))?.id ?? "",
          content: lines(note.content),
        });
  return { html: blocks(doc.content), footnotes };
}
