import { type AnyExtension, mergeAttributes, Node } from "@tiptap/core";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { attribute, sectionNodes } from "./sections.ts";
import { Embed } from "./video.ts";

// The editor's schema must match how rich text is stored (packages/core/src/content/markdown.ts):
// same node names, same attributes. Anything it can't represent exactly falls back to Markdown
// (see `fitsEditor`), so editing never loses content.

/** Attributes kept as they are, with no default. */
const keep = (...names: string[]) =>
  Object.fromEntries(names.map((n) => [n, { default: null, rendered: false }]));

const Image = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    ...keep("src", "alt", "caption", "title", "width", "height"),
    ...attribute("mediaId", "media-id"),
    ...attribute("align"),
    ...attribute("size"),
  }),
  // What's shown says the rest, so a copied image is whole again where it's pasted.
  parseHTML: () => [
    {
      tag: "figure[data-cf-image]",
      getAttrs: (el) => ({
        src: el.querySelector("img")?.getAttribute("src") ?? null,
        alt: el.querySelector("img")?.getAttribute("alt") ?? null,
        caption: el.querySelector("figcaption")?.textContent || null,
      }),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    "figure",
    mergeAttributes(HTMLAttributes, { "data-cf-image": "", class: "cf-image" }),
    ["img", { src: String(node.attrs.src ?? ""), alt: String(node.attrs.alt ?? "") }],
    ...(node.attrs.caption ? [["figcaption", {}, String(node.attrs.caption)]] : []),
  ],
});

const FootnoteRef = Node.create({
  name: "footnoteRef",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => keep("label"),
  parseHTML: () => [{ tag: "sup[data-cf-footnote]" }],
  renderHTML: ({ node }) => [
    "sup",
    { "data-cf-footnote": "", class: "cf-footnote-ref" },
    `[${String(node.attrs.label ?? "")}]`,
  ],
});

const Footnotes = Node.create({
  name: "footnotes",
  group: "block",
  content: "footnote+",
  parseHTML: () => [{ tag: "section[data-cf-footnotes]" }],
  renderHTML: () => ["section", { "data-cf-footnotes": "", class: "cf-footnotes" }, 0],
});

const Footnote = Node.create({
  name: "footnote",
  // Imported sites sometimes have empty footnotes; they must still open in the editor.
  content: "block*",
  defining: true,
  addAttributes: () => keep("label"),
  parseHTML: () => [{ tag: "div[data-cf-footnote-body]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, {
      "data-cf-footnote-body": "",
      "data-label": String(node.attrs.label ?? ""),
    }),
    0,
  ],
});

/** Imported raw HTML, kept as is and shown as a locked block. */
const LegacyHtml = Node.create({
  name: "legacyHtml",
  group: "block",
  atom: true,
  addAttributes: () => keep("html", "source"),
  parseHTML: () => [{ tag: "div[data-cf-html]" }],
  renderHTML: () => [
    "div",
    { "data-cf-html": "", class: "cf-legacy" },
    "Old HTML, kept as it is. Choose “Edit as Markdown instead” to change it.",
  ],
});

export const extensions: AnyExtension[] = [
  StarterKit.configure({
    // Not in the stored format, or would change documents just by opening them.
    underline: false,
    trailingNode: false,
    heading: { levels: [2, 3, 4, 5, 6] },
    link: {
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { target: null, rel: null, class: null },
    },
  }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  Image,
  Embed,
  FootnoteRef,
  Footnotes,
  Footnote,
  LegacyHtml,
  ...sectionNodes,
];
