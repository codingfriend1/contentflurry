import { videoEmbed, videoPlayer } from "@contentflurry/schema/video";
import { type Editor, Node } from "@tiptap/core";
import { NodeSelection, Plugin } from "@tiptap/pm/state";
import { fits, place } from "./sections.ts";
import type { SlashItem } from "./slash.ts";

// A video in the text. It asks for the address in its own place, then shows the same player visitors
// get. One that never got an address isn't saved (see `normalizeDoc`).

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  set: Partial<HTMLElementTagNameMap[K]> = {},
  ...inside: (globalThis.Node | string)[]
): HTMLElementTagNameMap[K] => {
  const made = Object.assign(document.createElement(tag), set);
  made.append(...inside);
  return made;
};

let counter = 0;

export const Embed = Node.create({
  name: "embed",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    url: { default: null, rendered: false, parseHTML: (el) => el.getAttribute("data-url") },
    title: { default: null, rendered: false, parseHTML: (el) => el.getAttribute("data-title") },
  }),
  parseHTML: () => [{ tag: "div[data-cf-embed]" }],
  renderHTML: ({ node: { attrs } }) => [
    "div",
    {
      "data-cf-embed": "",
      ...(attrs.url ? { "data-url": String(attrs.url) } : {}),
      ...(attrs.title ? { "data-title": String(attrs.title) } : {}),
    },
    String(attrs.url ?? ""),
  ],

  addNodeView() {
    return ({ editor, node, getPos }) => {
      let url = String(node.attrs.url ?? "");
      const dom = element("div", { className: "cf-embed", contentEditable: "false" });

      const remove = () => {
        const from = getPos();
        if (from === undefined) return;
        editor
          .chain()
          .focus()
          .deleteRange({ from, to: from + 1 })
          .run();
      };
      const button = (text: string, run: () => void) => {
        const b = element("button", { type: "button", textContent: text });
        b.addEventListener("click", run);
        return b;
      };

      const ask = () => {
        const id = `video-${++counter}`;
        const input = element("input", {
          id,
          type: "url",
          value: url,
          placeholder: "https://www.youtube.com/watch?v=…",
          autocomplete: "off",
        });
        const problem = element("p", { id: `${id}-problem`, className: "rt-problem" });
        problem.setAttribute("role", "alert");
        input.setAttribute("aria-describedby", problem.id);
        const add = () => {
          const next = input.value.trim();
          const from = getPos();
          if (!videoEmbed(next)) {
            problem.textContent = next
              ? "That isn't the address of a YouTube or Vimeo video. Open the video there, and copy its address or its Share link."
              : "Paste the video's address first.";
            input.setAttribute("aria-invalid", "true");
            input.focus();
            return;
          }
          if (from === undefined) return;
          const { tr } = editor.state;
          tr.setNodeMarkup(from, undefined, { url: next, title: null });
          editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
          if (next === url) show();
          editor.commands.focus();
        };
        input.addEventListener("keydown", (event) => {
          // Enter would send the whole page's form.
          if (event.key === "Enter") {
            event.preventDefault();
            add();
          } else if (event.key === "Escape") {
            event.preventDefault();
            url ? show() : remove();
          }
        });
        input.addEventListener("paste", () => setTimeout(() => videoEmbed(input.value) && add()));
        dom.replaceChildren(
          element("label", { htmlFor: id }, "YouTube or Vimeo address"),
          element(
            "div",
            { className: "cf-embed-row" },
            input,
            button(url ? "Change" : "Add video", add),
            button("Cancel", () => (url ? show() : remove())),
          ),
          problem,
        );
        // After the editor has taken the focus itself.
        setTimeout(() => {
          if (!input.isConnected) return;
          input.focus();
          input.select();
        }, 50);
      };

      const show = () => {
        const player = videoPlayer(url);
        const frame = player
          ? element("iframe", {
              src: player,
              title: String(node.attrs.title ?? "Video"),
              loading: "lazy",
              allow: "encrypted-media; fullscreen; picture-in-picture",
              allowFullscreen: true,
              referrerPolicy: "strict-origin-when-cross-origin",
            })
          : "Visitors see a link here, because this isn't a YouTube or Vimeo video.";
        dom.replaceChildren(
          frame,
          element(
            "div",
            { className: "cf-embed-row" },
            element("span", { className: "cf-embed-address", textContent: url }),
            button("Change video", ask),
            button("Remove video", remove),
          ),
        );
      };

      url ? show() : ask();
      return {
        dom,
        // Typing and pressing things in here is for the block, not for the text around it.
        stopEvent: (event) =>
          event.target instanceof Element && event.target.closest("input, button, label") !== null,
        ignoreMutation: () => true,
        update: (next) => {
          if (next.type !== node.type) return false;
          const changed = String(next.attrs.url ?? "");
          if (changed !== url) {
            url = changed;
            url ? show() : ask();
          }
          return true;
        },
      };
    };
  },

  // A video's address pasted on an empty line is the video.
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        props: {
          handlePaste: (_, event) => {
            const url = event.clipboardData?.getData("text/plain").trim() ?? "";
            const { $from, empty } = editor.state.selection;
            const line = $from.parent;
            if (!empty || line.type.name !== "paragraph" || line.content.size) return false;
            if (!videoEmbed(url) || !fits("embed")(editor)) return false;
            place(editor, { type: "embed", attrs: { url } });
            return true;
          },
        },
      }),
    ];
  },
});

export const videoItem: SlashItem = {
  label: "Video",
  hint: "From YouTube or Vimeo",
  keywords: "video youtube vimeo embed player movie",
  fits: fits("embed"),
  run: (e: Editor) => place(e, { type: "embed" }),
};
