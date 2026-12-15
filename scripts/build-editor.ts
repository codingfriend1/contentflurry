// Bundles the admin's browser scripts into files the admin serves itself: the rich text editor
// (Tiptap) for edit pages, and the small page script (instant search, palette, drag and drop) for
// every signed-in page. The output is committed, so running the site needs no build step; run this
// after changing anything in packages/admin/editor or packages/admin/client, or upgrading Tiptap.
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

const root = fileURLToPath(new URL("..", import.meta.url));
await build({
  cwd: `${root}packages/admin`,
  input: `${root}packages/admin/editor/main.ts`,
  platform: "browser",
  output: {
    file: `${root}packages/admin/assets/editor.js`,
    format: "iife",
    minify: true,
    banner:
      "/* ContentFlurry admin editor. Built by scripts/build-editor.ts from packages/admin/editor; includes Tiptap and ProseMirror (MIT). */",
  },
});
await build({
  cwd: `${root}packages/admin`,
  input: `${root}packages/admin/client/main.ts`,
  platform: "browser",
  output: {
    file: `${root}packages/admin/assets/admin.js`,
    format: "iife",
    minify: true,
    banner:
      "/* ContentFlurry admin page script. Built by scripts/build-editor.ts from packages/admin/client. */",
  },
});
