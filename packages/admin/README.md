# The admin

Where people run the site. It's drawn on the server, and every page works without scripts.

| | |
| --- | --- |
| [`src/pages/`](src/pages/README.md) | One file for each area, and how to add a page |
| [`src/tools.ts`](src/tools.ts) | What the pages share: who is signed in, the frame, forms, words for roles |
| [`src/areas.ts`](src/areas.ts) | The menu |
| [`src/admin.ts`](src/admin.ts) | Puts it together, and shows errors |
| [`client/`](client/main.ts) | Small scripts that make it faster to use |
| [`editor/`](editor/main.ts) | The visual editor |

After changing `client/` or `editor/`, run `pnpm build:editor`. What it makes is in `assets/` and is committed, so a site needs no build step. The styles are in [`assets/css`](assets/css/), written by hand and checked by `pnpm lint`: one file for each part of the admin, served as one `admin.css` in the order of their numbers. A later file may change what an earlier one says, so a new rule goes in the file of its part, and moving one to another file can change how it looks.

## How it should feel

- **Organized by what people want to do**, with one home for each thing.
- **Nothing goes live by accident.** Buttons say what will happen, and a preview is the real page.
- **Mistakes cost nothing.** What was typed is kept, the message says how to fix it, and most things can be undone.
- **Plain words**, with no codes or names from the code.
- **For everyone.** Every page works with a keyboard and a screen reader, and is checked against WCAG 2.2 AA.

## The scripts

A page works first. Then a script in `client/` adds speed: results while typing, a command palette, dialogs, dragging. Most find their place by a `data-` attribute and fetch the page the link or form would have opened, so there's no second way to get anything and no second place to check who may.

## The editor

Tiptap, with the same nodes and attributes as what's stored, in [`markdown.ts`](../../libraries/text/src/markdown.ts). [`fits.ts`](editor/fits.ts) checks that a text comes out of the editor exactly as it went in. When one wouldn't, it's edited as Markdown, so opening something can never lose part of it.

Adding a kind of block means adding it in both, and in the theme SDK's `RichText`, which draws it.

## Signing in

Passkeys, sign-in links and emails are in [authentication](../../libraries/authentication/README.md). A sign-in link works once. Every form carries a token, and every change has to come from the site itself.
