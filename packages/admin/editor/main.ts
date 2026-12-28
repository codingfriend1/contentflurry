import { Editor } from "@tiptap/core";
import type { NodeType } from "@tiptap/pm/model";
import { type EditorState, TextSelection } from "@tiptap/pm/state";
import { extensions } from "./extensions.ts";
import { fitsEditor } from "./fits.ts";
import { normalizeDoc } from "./normalize.ts";
import { sectionBar, useBlocks, usePieces } from "./sections.ts";
import { attachSlashMenu, slashItems } from "./slash.ts";
import "./autosave.ts";

// Turns each rich text box on the edit page into a visual editor. Without this script (or for a
// document the editor can't hold exactly), the Markdown box keeps working as before.

const safeUrl = (url: string) => /^(https?:|mailto:|tel:|\/|#)/i.test(url.trim());

interface Tool {
  label: string;
  title: string;
  run: (e: Editor) => void;
  active?: (e: Editor) => boolean;
}

const tools: Tool[] = [
  {
    label: "B",
    title: "Bold",
    run: (e) => e.chain().focus().toggleBold().run(),
    active: (e) => e.isActive("bold"),
  },
  {
    label: "I",
    title: "Italic",
    run: (e) => e.chain().focus().toggleItalic().run(),
    active: (e) => e.isActive("italic"),
  },
  {
    label: "H2",
    title: "Heading",
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
    active: (e) => e.isActive("heading", { level: 2 }),
  },
  {
    label: "H3",
    title: "Subheading",
    run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(),
    active: (e) => e.isActive("heading", { level: 3 }),
  },
  {
    label: "• List",
    title: "Bulleted list",
    run: (e) => e.chain().focus().toggleBulletList().run(),
    active: (e) => e.isActive("bulletList"),
  },
  {
    label: "1. List",
    title: "Numbered list",
    run: (e) => e.chain().focus().toggleOrderedList().run(),
    active: (e) => e.isActive("orderedList"),
  },
  {
    label: "Quote",
    title: "Quote",
    run: (e) => e.chain().focus().toggleBlockquote().run(),
    active: (e) => e.isActive("blockquote"),
  },
  {
    label: "Link",
    title: "Link (select text first)",
    run: (e) => {
      const current = String(e.getAttributes("link").href ?? "");
      const url = window.prompt("Link address (leave empty to remove the link)", current);
      if (url === null) return;
      if (!url.trim()) e.chain().focus().extendMarkRange("link").unsetLink().run();
      else if (safeUrl(url))
        e.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
      else
        window.alert(
          "Use a web address (https://…), an email (mailto:…) or a path on this site (/…).",
        );
    },
    active: (e) => e.isActive("link"),
  },
  {
    label: "Image",
    title: "Add an image from your library",
    run: (e) => pickImage(e),
  },
  {
    label: "PDF",
    title: "Link to a PDF from your library",
    run: (e) => pickPdf(e),
  },
  {
    label: "+ Block",
    title: "Add a block, such as a callout, a button or a table",
    run: (e) => addBlock(e),
  },
  { label: "↶", title: "Undo", run: (e) => e.chain().focus().undo().run() },
  { label: "↷", title: "Redo", run: (e) => e.chain().focus().redo().run() },
];

/** Opens the list of blocks on an empty line, the way typing "/" there does. */
function addBlock(editor: Editor): void {
  // Now, not at the next frame as the editor's own focus does, so what's typed next isn't lost.
  editor.view.focus();
  const { $from } = editor.state.selection;
  const line = $from.parent;
  if (line.type.name === "paragraph" && !line.content.size)
    editor.chain().focus().insertContent("/").run();
  else {
    const after = $from.depth ? $from.after() : editor.state.doc.content.size;
    editor
      .chain()
      .insertContentAt(after, { type: "paragraph", content: [{ type: "text", text: "/" }] })
      .focus(after + 2)
      .run();
  }
}

/**
 * Where a picture goes: on the empty line the cursor is in, after a paragraph it's at the end of, or
 * else before that paragraph. Never in the middle of one, which would cut it in two.
 */
function spotFor({ doc, selection, schema }: EditorState): { from: number; to: number } {
  const image = schema.nodes.image as NodeType;
  const { $from } = selection;
  const line = $from.parent;
  if (!line.isTextblock) return { from: selection.to, to: selection.to };
  const last = $from.parentOffset === line.content.size;
  for (let depth = $from.depth; depth > 0; depth--) {
    const [before, after] = [$from.before(depth), $from.after(depth)];
    const index = $from.index(depth - 1);
    const fits = (from: number, to: number) =>
      $from.node(depth - 1).canReplaceWith(from, to, image);
    if (depth === $from.depth && !line.content.size && fits(index, index + 1))
      return { from: before, to: after };
    const at = last ? index + 1 : index;
    if (fits(at, at)) return last ? { from: after, to: after } : { from: before, to: before };
  }
  return { from: doc.content.size, to: doc.content.size };
}

// The chooser is in the admin's page script (client/chooser.ts), shared with image fields. Picking
// one adds it where the cursor is, with its description and caption.
function pickImage(editor: Editor): void {
  const done = (image: { id: string; url: string; alt: string; caption: string }) => {
    if (!safeUrl(image.url)) return;
    const { state } = editor;
    const { from, to } = spotFor(state);
    const { image: type, paragraph } = state.schema.nodes;
    const node = type?.create({
      src: image.url,
      alt: image.alt,
      mediaId: image.id,
      caption: image.caption || null,
    });
    if (!node || !paragraph) return;
    const tr = state.tr.replaceWith(from, to, node);
    // What's typed next goes after it, on a new line when it's the last thing.
    const end = from + node.nodeSize;
    if (!tr.doc.resolve(end).nodeAfter) tr.insert(end, paragraph.create());
    tr.setSelection(TextSelection.near(tr.doc.resolve(end)));
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
  };
  document.dispatchEvent(
    new CustomEvent("cf:choose-file", { detail: { accept: ["image/*"], done } }),
  );
}

/** Links the chosen words to a PDF or, when none are, adds its title as the link. */
function pickPdf(editor: Editor): void {
  const done = (pdf: { url: string; alt: string; filename: string }) => {
    if (!safeUrl(pdf.url)) return;
    const link = { type: "link", attrs: { href: pdf.url } };
    const { empty } = editor.state.selection;
    if (!empty || editor.isActive("link"))
      editor.chain().focus().extendMarkRange("link").setLink({ href: pdf.url }).run();
    else
      editor
        .chain()
        .focus()
        .insertContent([
          { type: "text", text: pdf.alt.trim() || pdf.filename, marks: [link] },
          { type: "text", text: " " },
        ])
        .run();
  };
  document.dispatchEvent(
    new CustomEvent("cf:choose-file", { detail: { accept: ["application/pdf"], done } }),
  );
}

function mount(box: HTMLTextAreaElement): void {
  let doc: unknown;
  try {
    doc = JSON.parse(box.dataset.richJson ?? "null");
  } catch {
    return;
  }
  usePieces(JSON.parse(box.dataset.richPlugins ?? "[]"));
  useBlocks(JSON.parse(box.dataset.richBlocks ?? "[]"));
  if (doc !== null && !fitsEditor(doc)) return;
  const name = box.name;
  const field = box.closest(".field");
  const toolbar = document.createElement("div");
  toolbar.className = "rt-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Formatting");
  const surface = document.createElement("div");
  surface.className = "rt-surface";
  const value = document.createElement("input");
  value.type = "hidden";
  value.name = `${name}__json`;

  const editor = new Editor({
    element: surface,
    extensions,
    // Tiptap adds a <style> tag otherwise, which the admin's CSP blocks; admin.css has the rules.
    injectCSS: false,
    ...(doc ? { content: doc as object } : {}),
    editorProps: {
      attributes: { class: "rt-content", "aria-label": box.labels?.[0]?.textContent ?? "Text" },
    },
  });
  const sync = () => {
    const next = JSON.stringify(normalizeDoc(editor.getJSON()));
    const changed = value.value !== "" && next !== value.value;
    value.value = next;
    // A hidden field fires no input event, so tell autosave the text changed.
    if (changed) value.dispatchEvent(new Event("input", { bubbles: true }));
    for (const [i, t] of tools.entries()) {
      const b = toolbar.children[i] as HTMLButtonElement;
      b.setAttribute("aria-pressed", String(Boolean(t.active?.(editor))));
    }
  };
  for (const t of tools) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = t.label;
    b.title = t.title;
    b.addEventListener("click", () => {
      // The editor's own focus waits for the next frame, so a letter typed right after a click
      // went to the button and was lost. Taking the focus back now keeps it, as in addBlock.
      editor.view.focus();
      t.run(editor);
    });
    toolbar.append(b);
  }
  const bar = sectionBar(editor);
  editor.on("transaction", sync);
  sync();
  attachSlashMenu(editor, surface, slashItems(pickImage, pickPdf));

  // The Markdown box stays in the page but no longer submits; the editor's JSON does.
  box.removeAttribute("name");
  box.hidden = true;
  field?.querySelector(".md-help")?.setAttribute("hidden", "");
  const bars = document.createElement("div");
  bars.className = "rt-bars";
  bars.append(toolbar, bar);
  box.after(bars, surface, value);
}

for (const box of document.querySelectorAll<HTMLTextAreaElement>("textarea[data-rich-json]"))
  mount(box);

const writerBar = document.querySelector<HTMLElement>(".writer-bar");
if (writerBar)
  new ResizeObserver(() =>
    document.documentElement.style.setProperty("--writer-bar", `${writerBar.offsetHeight}px`),
  ).observe(writerBar);
