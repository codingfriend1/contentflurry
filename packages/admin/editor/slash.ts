import type { Editor } from "@tiptap/core";
import { pluginItems, sectionItems, themeItems } from "./sections.ts";

// Typing "/" at the start of an empty line opens a list of blocks to add. Keep typing to filter,
// use the arrow keys and Enter to choose, or Escape to close. Every block can be added without
// the mouse.

export interface SlashItem {
  label: string;
  hint: string;
  keywords: string;
  /** Left out of the list where it can't go. */
  fits?: (e: Editor) => boolean;
  run: (e: Editor) => void;
}

export function slashItems(pickImage: (e: Editor) => void): SlashItem[] {
  return [
    {
      label: "Heading",
      hint: "Big section title",
      keywords: "h2 title heading",
      run: (e) => e.chain().focus().setHeading({ level: 2 }).run(),
    },
    {
      label: "Subheading",
      hint: "Smaller title",
      keywords: "h3 subtitle subheading",
      run: (e) => e.chain().focus().setHeading({ level: 3 }).run(),
    },
    {
      label: "Bulleted list",
      hint: "• Points",
      keywords: "ul bullet list unordered",
      run: (e) => e.chain().focus().toggleBulletList().run(),
    },
    {
      label: "Numbered list",
      hint: "1. Steps",
      keywords: "ol numbered ordered list",
      run: (e) => e.chain().focus().toggleOrderedList().run(),
    },
    {
      label: "Quote",
      hint: "A quotation",
      keywords: "blockquote quote",
      run: (e) => e.chain().focus().setBlockquote().run(),
    },
    ...sectionItems,
    {
      label: "Code",
      hint: "Code or commands",
      keywords: "code pre snippet",
      run: (e) => e.chain().focus().setCodeBlock().run(),
    },
    {
      label: "Table",
      hint: "Rows and columns",
      keywords: "table grid",
      run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    {
      label: "Divider",
      hint: "A line between sections",
      keywords: "hr divider line rule separator",
      run: (e) => e.chain().focus().setHorizontalRule().run(),
    },
    {
      label: "Image",
      hint: "From your library",
      keywords: "image picture photo media",
      run: (e) => pickImage(e),
    },
    {
      label: "Video",
      hint: "YouTube or Vimeo address",
      keywords: "video youtube vimeo embed",
      run: (e) => {
        const url = window.prompt("Video address (YouTube or Vimeo)");
        if (!url) return;
        if (
          !/^https:\/\/(www\.)?(youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)\//i.test(
            url.trim(),
          )
        ) {
          window.alert("Use a YouTube or Vimeo address that starts with https://.");
          return;
        }
        e.chain()
          .focus()
          .insertContent({ type: "embed", attrs: { url: url.trim() } })
          .run();
      },
    },
    ...themeItems(),
    ...pluginItems(),
  ];
}

let counter = 0;

export function attachSlashMenu(editor: Editor, surface: HTMLElement, items: SlashItem[]): void {
  const id = `slash-${++counter}`;
  const menu = document.createElement("ul");
  menu.className = "slash-menu";
  menu.id = id;
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", "Add a block");
  menu.hidden = true;
  document.body.append(menu);
  const content = editor.view.dom as HTMLElement;

  let shown: SlashItem[] = [];
  let active = 0;
  let range: { from: number; to: number } | null = null;

  const close = () => {
    menu.hidden = true;
    range = null;
    content.removeAttribute("aria-activedescendant");
    content.removeAttribute("aria-controls");
  };
  const paint = () => {
    menu.replaceChildren(
      ...shown.map((item, i) => {
        const li = document.createElement("li");
        li.id = `${id}-${i}`;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === active));
        const name = document.createElement("strong");
        name.textContent = item.label;
        const hint = document.createElement("span");
        hint.textContent = item.hint;
        li.append(name, hint);
        li.addEventListener("mousedown", (event) => {
          event.preventDefault();
          choose(i);
        });
        return li;
      }),
    );
    content.setAttribute("aria-controls", id);
    content.setAttribute("aria-activedescendant", `${id}-${active}`);
    menu.children[active]?.scrollIntoView({ block: "nearest" });
  };
  const choose = (i: number) => {
    const item = shown[i];
    if (!item || !range) return;
    editor.chain().focus().deleteRange(range).run();
    close();
    item.run(editor);
  };

  const check = () => {
    const { state } = editor;
    const { $from, empty } = state.selection;
    const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
    const match = /^\/([\p{L}\p{N} ]{0,20})$/u.exec(before);
    if (
      !empty ||
      $from.parent.type.name !== "paragraph" ||
      !match ||
      $from.parentOffset !== $from.parent.content.size
    ) {
      close();
      return;
    }
    const query = (match[1] ?? "").trim().toLowerCase();
    shown = items.filter(
      (item) =>
        (item.fits?.(editor) ?? true) &&
        (!query || `${item.label} ${item.keywords}`.toLowerCase().includes(query)),
    );
    if (!shown.length) {
      close();
      return;
    }
    active = Math.min(active, shown.length - 1);
    range = { from: $from.start(), to: $from.pos };
    const at = editor.view.coordsAtPos($from.pos);
    menu.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - 280))}px`;
    menu.style.top = `${at.bottom + 6}px`;
    menu.hidden = false;
    paint();
  };
  editor.on("update", check);
  editor.on("selectionUpdate", check);
  editor.on("blur", close);

  // Capture runs before the editor's own key handling.
  surface.addEventListener(
    "keydown",
    (event) => {
      if (menu.hidden) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        active = (active + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
        paint();
      } else if (event.key === "Enter" || event.key === "Tab") {
        choose(active);
      } else if (event.key === "Escape") {
        close();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  window.addEventListener("scroll", () => !menu.hidden && check(), { passive: true });
}
