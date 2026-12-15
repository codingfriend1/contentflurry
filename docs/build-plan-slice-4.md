# Build plan: Slice 4, "Writing without friction"

Status: complete, except the focal point. Kept as a record of the plan; [the roadmap](design/14-roadmap.md) has the current state.

## Goal

Writing and editing in the admin feels finished: images are picked, not typed; work is never lost; adding a block is one keystroke; any two versions can be compared; and a draft can be checked at phone width before it goes live.

## Where the editor is today

- **Media fields are JSON boxes.** The site logo and cover images show a raw JSON text area. The media library exists, but fields can't pick from it.
- **Images are served at full size.** An imported 4000px photo is sent to a phone as is. There are no resized variants and no focal point.
- **Saving is manual.** Closing the tab loses unsaved work, and nothing shows when the last save was.
- **Adding a block means the toolbar.** There's no keyboard way to add a heading, image, quote, table or embed.
- **History lists versions but can't compare them.** Restoring is the only way to see an old version.
- **Previews are desktop only.**

## Steps

Each step is one pull request against `main`.

| # | Step | Done when |
|---|---|---|
| 1 | **Image picker for media fields.** Every `f.media()` field shows the chosen image with Choose, Upload and Remove. Choosing opens the media library in a dialog with search; it works without scripts (a page of choices) and the editor script makes it a dialog. | Site logo and cover can be set and cleared without JSON; the stored value is unchanged; keyboard and screen reader work |
| 2 | **Autosave.** While typing, the edit page saves a draft every few seconds of quiet, merged into one version per editing session, and shows "Saved 4s ago". Leaving with unsaved changes asks first. | Closing the tab mid-sentence loses at most a few seconds; history doesn't fill with one version per keystroke |
| 3 | **Slash menu.** Typing `/` on an empty line opens a filterable list of blocks (headings, list, quote, code, table, image, embed, footnote). | Every block can be added without the mouse |
| 4 | **Compare versions.** Pick any two versions in History: rich text with insertions and deletions marked, other fields as before and after. | Compare shows exactly what Claude changed in a draft before you publish it |
| 5 | **Phone-width preview.** Preview draft gets Desktop, Tablet and Phone widths. | A draft can be checked at 375px without a phone |
| 6 | **Resized images and focal point.** Variants generated on upload and import (widths such as 480, 960, 1600, in WebP), `srcset` in `RichText` and `ctx.media`, and a focal point on the image's detail page that crops respect. **Needs a decision first:** resizing needs an image library. Options are a WebAssembly encoder (no native build, works in the desktop app) or resizing in the browser at upload. A new runtime dependency needs the owner's approval. | A phone downloads a phone-sized image; the original is kept |

## Not in this slice

Command palette, keyboard shortcuts beyond the slash menu, offline edits, collaboration and comments, AI alt-text suggestions, media folders and tags.
