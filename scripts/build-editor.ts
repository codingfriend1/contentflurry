// Bundles the admin's rich text editor (Tiptap) into one file the admin serves itself.
// The output is committed, so running the site needs no build step; run this after changing
// anything in packages/admin/editor or upgrading Tiptap.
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
