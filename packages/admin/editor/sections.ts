import { type Editor, mergeAttributes, Node } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { SlashItem } from "./slash.ts";

// Callouts, banners, buttons and rows of features (D-123). They're typed into in place, and a bar
// under the toolbar changes whichever one the cursor is in.

// No sections inside sections: they'd be hard to lay out, and to get back out of.
const inside = "(paragraph | heading | bulletList | orderedList | image | button)+";

const box = (name: string, content: string, group?: string) =>
  Node.create({
    name,
    ...(group ? { group } : {}),
    content,
    defining: true,
    parseHTML: () => [{ tag: `div[data-cf-${name}]` }],
    renderHTML: () => ["div", { [`data-cf-${name}`]: "", class: `cf-${name}` }, 0],
  });

/** An attribute that's kept when a block is copied and pasted. */
export const attribute = (name: string, html = name) => ({
  [name]: {
    default: null,
    parseHTML: (el: HTMLElement) => el.getAttribute(`data-${html}`),
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs[name] ? { [`data-${html}`]: String(attrs[name]) } : {},
  },
});

const Callout = box("callout", inside, "block").extend({
  addAttributes: () => attribute("tone"),
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-cf-callout": "", class: "cf-callout" }),
    0,
  ],
});

const Button = Node.create({
  name: "button",
  group: "block",
  content: "text*",
  marks: "",
  defining: true,
  addAttributes: () => attribute("href"),
  parseHTML: () => [{ tag: "div[data-cf-button]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-cf-button": "", class: "cf-button" }),
    ["span", {}, 0],
  ],
});

const Feature = box(
  "feature",
  "heading (paragraph | bulletList | orderedList | image | button)*",
).extend({
  addKeyboardShortcuts() {
    return { Enter: () => toEmptyLine(this.editor) || leaveFeature(this.editor) };
  },
});

/** A piece a plugin can show in the text, as the page lists them. */
export interface PluginPiece {
  /** `contact`, or `shop/cart` for one of several. */
  name: string;
  label: string;
  on: boolean;
}

// The same for every text on the page, so it's read once and the block can say what it is.
let pieces: PluginPiece[] = [];
export const usePieces = (list: PluginPiece[]): void => {
  pieces = list;
};

const pieceOf = (attrs: Record<string, unknown>) => {
  const name = [attrs.plugin, attrs.piece].filter(Boolean).join("/");
  const known = pieces.find((p) => p.name === name || p.name.startsWith(`${name}/`));
  return {
    label: known?.label ?? name,
    on: known?.on ?? false,
    says: known?.on
      ? "From a plugin. Preview shows how it looks."
      : "Visitors see nothing here, because this plugin isn't on. Turning it on brings it back.",
  };
};

/** Something a plugin shows (D-124). It's drawn when the page is, so here it's only a box with its name. */
const Plugin = Node.create({
  name: "plugin",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({ ...attribute("plugin"), ...attribute("piece") }),
  parseHTML: () => [{ tag: "div[data-cf-plugin]" }],
  renderHTML: ({ node, HTMLAttributes }) => {
    const { label, on, says } = pieceOf(node.attrs);
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-cf-plugin": "",
        class: "cf-plugin",
        ...(on ? {} : { "data-off": "" }),
      }),
      ["strong", {}, label],
      ["span", {}, says],
    ];
  },
});

/** A block of the theme's own, as the page lists them (D-136). */
export interface ThemeBlock {
  name: string;
  label: string;
  hint: string;
  start: string[];
}

let blocks: ThemeBlock[] = [];
export const useBlocks = (list: ThemeBlock[]): void => {
  blocks = list;
};

const blockOf = (attrs: Record<string, unknown>) => {
  const known = blocks.find((b) => b.name === attrs.name);
  return {
    label: known?.label ?? String(attrs.name),
    says: known
      ? "From your theme. Preview shows how it looks."
      : "Your theme doesn't have this block, so visitors see only what's in it.",
  };
};

const ThemeBlockNode = box("themeBlock", inside, "block").extend({
  addAttributes: () => attribute("name"),
  parseHTML: () => [{ tag: "div[data-cf-theme-block]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, {
      "data-cf-theme-block": "",
      "data-label": blockOf(node.attrs).label,
      class: "cf-theme-block",
    }),
    0,
  ],
});

export const sectionNodes = [
  Callout,
  box("banner", inside, "block").extend({
    addKeyboardShortcuts() {
      return { Enter: () => toEmptyLine(this.editor) };
    },
  }),
  box("features", "feature+", "block"),
  Feature,
  Button,
  ThemeBlockNode,
  Plugin,
];

/** The kind of section the cursor is in, the innermost first, and where it is. */
function around(editor: Editor, ...names: string[]) {
  const { selection } = editor.state;
  const { $from } = selection;
  if (selection instanceof NodeSelection && names.includes(selection.node.type.name))
    return { node: selection.node, from: selection.from, to: selection.to, depth: $from.depth + 1 };
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (names.includes(node.type.name))
      return { node, from: $from.before(depth), to: $from.after(depth), depth };
  }
  return null;
}

/** Enter after a title goes to the empty line that's already there, instead of adding another. */
function toEmptyLine(editor: Editor): boolean {
  const at = around(editor, "feature", "banner", "themeBlock");
  const { $from, empty } = editor.state.selection;
  if (!at || !empty || $from.depth !== at.depth + 1) return false;
  if ($from.parent.type.name !== "heading" || $from.parentOffset !== $from.parent.content.size)
    return false;
  const next = at.node.maybeChild($from.index(at.depth) + 1);
  if (next?.type.name !== "paragraph" || next.content.size) return false;
  return editor.commands.setTextSelection($from.after() + 1);
}

/** Enter on an empty last line goes on to the next feature, or out of the row after the last one. */
function leaveFeature(editor: Editor): boolean {
  const feature = around(editor, "feature");
  const { $from, empty } = editor.state.selection;
  if (!feature || !empty || $from.depth !== feature.depth + 1) return false;
  const line = $from.parent;
  if (line.type.name !== "paragraph" || line.content.size || $from.after() !== feature.to - 1)
    return false;
  const row = $from.node(feature.depth - 1);
  const last = $from.index(feature.depth - 1) === row.childCount - 1;
  const { tr, schema } = editor.state;
  tr.delete($from.before(), $from.after());
  const after = tr.mapping.map(feature.to) + (last ? 1 : 0);
  const paragraph = schema.nodes.paragraph;
  if (last && paragraph) tr.insert(after, paragraph.create());
  tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string };

/** Put a block where the empty line with the cursor is, with the cursor in its first text. */
export function place(editor: Editor, block: Json): void {
  const { $from } = editor.state.selection;
  const [from, to] = [$from.before(), $from.after()];
  const last = $from.depth === 1 && to === editor.state.doc.content.size;
  editor
    .chain()
    .focus()
    .insertContentAt({ from, to }, last ? [block, { type: "paragraph" }] : [block])
    .command(({ tr }) => {
      tr.setSelection(TextSelection.near(tr.doc.resolve(from + 1)));
      return true;
    })
    .run();
}

export const fits = (name: string) => (editor: Editor) => {
  const { $from } = editor.state.selection;
  const type = editor.schema.nodes[name];
  return Boolean(
    type &&
      $from.depth > 0 &&
      $from
        .node(-1)
        .canReplaceWith($from.index($from.depth - 1), $from.indexAfter($from.depth - 1), type),
  );
};

const heading = (level: number): Json => ({ type: "heading", attrs: { level } });

/** One below the heading before the cursor, so a new one never skips a level. */
function levelHere(editor: Editor): number {
  let level = 1;
  const { $from } = editor.state.selection;
  editor.state.doc.nodesBetween(0, $from.pos, (node) => {
    if (node.type.name === "heading") level = Number(node.attrs.level);
  });
  return Math.min(Math.max(level + 1, 2), 3);
}

export const sectionItems: SlashItem[] = [
  {
    label: "Callout",
    hint: "A box that stands out",
    keywords: "callout note tip warning notice info box",
    fits: fits("callout"),
    run: (e) => place(e, { type: "callout", content: [{ type: "paragraph" }] }),
  },
  {
    label: "Button",
    hint: "A link that's easy to press",
    keywords: "button link call to action cta",
    fits: fits("button"),
    run: (e) => place(e, { type: "button" }),
  },
  {
    label: "Banner",
    hint: "A title, a sentence and a button",
    keywords: "banner hero call to action cta section",
    fits: fits("banner"),
    run: (e) =>
      place(e, {
        type: "banner",
        content: [heading(2), { type: "paragraph" }, { type: "button" }],
      }),
  },
  {
    label: "Row of features",
    hint: "Short points side by side",
    keywords: "features columns cards grid row benefits services",
    fits: fits("features"),
    run: (e) => {
      const feature = {
        type: "feature",
        content: [heading(levelHere(e)), { type: "paragraph" }],
      };
      place(e, { type: "features", content: [feature, feature, feature] });
    },
  },
];

/** One for each block of the theme's own. */
export const themeItems = (): SlashItem[] =>
  blocks.map(({ name, label, hint, start }) => ({
    label,
    hint,
    keywords: `theme block ${name}`,
    fits: fits("themeBlock"),
    run: (e) => {
      const part = (kind: string): Json => {
        if (kind === "heading") return heading(levelHere(e));
        if (kind === "button") return { type: "button" };
        const line = { type: "paragraph" };
        return kind === "list"
          ? { type: "bulletList", content: [{ type: "listItem", content: [line] }] }
          : line;
      };
      place(e, { type: "themeBlock", attrs: { name }, content: start.map(part) });
    },
  }));

/** One for each piece, left out while it's in the text already: it shows once on a page. */
export const pluginItems = (): SlashItem[] =>
  pieces
    .filter((p) => p.on)
    .map(({ name, label }) => {
      const [plugin, piece = null] = name.split("/");
      return {
        label,
        hint: "From a plugin",
        keywords: `plugin ${name}`,
        fits: (e) => {
          let used = false;
          e.state.doc.descendants((node) => {
            used ||= node.type.name === "plugin" && pieceOf(node.attrs).label === label;
          });
          return !used && fits("plugin")(e);
        },
        run: (e) => place(e, { type: "plugin", attrs: { plugin, piece } }),
      };
    });

const tones = [
  ["", "Note"],
  ["tip", "Tip"],
  ["warning", "Warning"],
] as const;

/** Where an image is. Text goes around one at the side. */
const places = [
  ["left", "Left"],
  ["", "Center"],
  ["right", "Right"],
] as const;

const sizes = [
  ["small", "Small"],
  ["medium", "Medium"],
  ["large", "Large"],
  ["", "Full width"],
] as const;

/** Most features in one row; more than this is a list. */
const mostFeatures = 12;

/** The bar that changes the section the cursor is in. Hidden when it's in none. */
export function sectionBar(editor: Editor): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "rt-section";
  bar.hidden = true;
  bar.setAttribute("role", "group");
  const button = (label: string, run: () => void, pressed?: boolean) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
    b.addEventListener("click", run);
    return b;
  };
  const name = (text: string) => {
    const s = document.createElement("strong");
    s.textContent = text;
    bar.setAttribute("aria-label", text);
    return s;
  };
  const change = (names: string[], attrs: Record<string, unknown>) => {
    const at = around(editor, ...names);
    if (!at) return;
    const { tr, selection } = editor.state;
    tr.setNodeMarkup(at.from, undefined, { ...at.node.attrs, ...attrs });
    // A selected block is replaced by the changed one, so it has to be selected again.
    if (selection instanceof NodeSelection && selection.from === at.from)
      tr.setSelection(NodeSelection.create(tr.doc, at.from));
    editor.view.dispatch(tr);
  };
  const remove = (...names: string[]) => {
    const at = around(editor, ...names);
    if (at) editor.chain().focus().deleteRange({ from: at.from, to: at.to }).run();
  };

  const address = document.createElement("input");
  address.type = "text";
  address.placeholder = "/contact or https://…";
  address.setAttribute("aria-label", "Where the button goes");
  address.autocomplete = "off";
  const problem = document.createElement("span");
  problem.className = "rt-problem";
  problem.setAttribute("role", "status");
  address.addEventListener("input", () => {
    const href = address.value.trim();
    const safe = /^(https?:|mailto:|tel:|\/|#)/i.test(href);
    problem.textContent = href
      ? safe
        ? ""
        : "Start with / for a page here, or https:// for another site."
      : "Visitors don't see it until it has an address.";
    change(["button"], { href: safe ? href : null });
  });
  // Enter would send the whole page's form.
  address.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    editor.commands.focus();
  });

  let shown = "";
  const draw = () => {
    // While an address is typed the bar stays as it is.
    if (document.activeElement === address) return;
    const at = around(
      editor,
      "image",
      "plugin",
      "button",
      "callout",
      "banner",
      "feature",
      "themeBlock",
    );
    const kind = at?.node.type.name ?? "";
    const row = kind === "feature" ? around(editor, "features") : null;
    const key = JSON.stringify([kind, at?.from, at?.node.attrs, row?.node.childCount]);
    if (key === shown) return;
    shown = key;
    bar.hidden = !at;
    // The surface has square corners below the bar.
    if (!at) return bar.replaceChildren();
    if (kind === "image") {
      const { align, size } = at.node.attrs;
      const set = (attrs: Record<string, unknown>) => () => {
        change(["image"], attrs);
        editor.commands.focus();
      };
      const group = (label: string, buttons: HTMLElement[]) => {
        const g = document.createElement("span");
        g.className = "rt-choices";
        g.setAttribute("role", "group");
        g.setAttribute("aria-label", label);
        g.append(...buttons);
        return g;
      };
      bar.replaceChildren(
        name("Image"),
        // There's no room for text beside a full width image, so each choice brings one that fits.
        group(
          "Place",
          places.map(([to, label]) =>
            button(
              label,
              set({ align: to || null, ...(to && !size ? { size: "medium" } : {}) }),
              (align ?? "") === to,
            ),
          ),
        ),
        group(
          "Size",
          sizes.map(([to, label]) =>
            button(
              label,
              set({ size: to || null, ...(to ? {} : { align: null }) }),
              (size ?? (align ? "medium" : "")) === to,
            ),
          ),
        ),
        button("Remove image", () => remove("image")),
      );
    } else if (kind === "callout")
      bar.replaceChildren(
        name("Callout"),
        ...tones.map(([tone, label]) =>
          button(
            label,
            () => {
              change(["callout"], { tone: tone || null });
              editor.commands.focus();
            },
            (at.node.attrs.tone ?? "") === tone,
          ),
        ),
        button("Remove callout", () => remove("callout")),
      );
    else if (kind === "button") {
      address.value = String(at.node.attrs.href ?? "");
      problem.textContent = at.node.attrs.href
        ? ""
        : "Visitors don't see it until it has an address.";
      const goes = document.createElement("span");
      goes.textContent = "goes to";
      goes.setAttribute("aria-hidden", "true");
      bar.replaceChildren(
        name("Button"),
        goes,
        address,
        button("Remove button", () => remove("button")),
        problem,
      );
    } else if (kind === "plugin") {
      const { label, says } = pieceOf(at.node.attrs);
      const about = document.createElement("span");
      about.textContent = says;
      bar.replaceChildren(
        name(label),
        about,
        button("Remove it", () => remove("plugin")),
      );
    } else if (kind === "themeBlock") {
      const { label, says } = blockOf(at.node.attrs);
      const about = document.createElement("span");
      about.textContent = says;
      bar.replaceChildren(
        name(label),
        about,
        button("Remove it", () => remove("themeBlock")),
      );
    } else if (kind === "banner")
      bar.replaceChildren(
        name("Banner"),
        button("Remove banner", () => remove("banner")),
      );
    else {
      const count = row?.node.childCount ?? 1;
      bar.replaceChildren(
        name("Row of features"),
        ...(count < mostFeatures ? [button("Add one", addFeature)] : []),
        ...(count > 1 ? [button("Remove this one", () => remove("feature"))] : []),
        button("Remove the row", () => remove("features")),
      );
    }
  };
  const addFeature = () => {
    const at = around(editor, "feature");
    if (!at) return;
    const level = Number(at.node.firstChild?.attrs.level ?? 3);
    editor
      .chain()
      .focus()
      .insertContentAt(at.to, { type: "feature", content: [heading(level), { type: "paragraph" }] })
      .command(({ tr }) => {
        tr.setSelection(TextSelection.near(tr.doc.resolve(at.to + 1)));
        return true;
      })
      .run();
  };
  editor.on("transaction", draw);
  address.addEventListener("blur", () => {
    shown = "";
    draw();
  });
  return bar;
}
