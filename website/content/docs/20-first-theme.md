---
title: Your first theme
section: Themes
order: 20
summary: Start from a theme that works, and change one part at a time.
---
A theme is a folder of TSX files and a stylesheet. You don't start from nothing: yours builds on one that comes with ContentFlurry.

```bash
npx contentflurry new theme starter
npm run dev
```

That makes `theme/` with two small files, and your site looks just as it did. Use `editorial` instead of `starter` for the magazine look.

## Change the look

Your styles come after Starter's, so yours win. Save, then reload the page:

```css theme/styles.css
:root {
  --cf-color-accent: #b4462f;
}

h1 {
  letter-spacing: -0.02em;
}
```

## Change one part

List Starter's files, and copy the one you want to change:

```bash
npx contentflurry theme copy
npx contentflurry theme copy components/Shell.tsx
```

Your copy takes the place of Starter's, wherever it's used.

## Add to a part

Often you only want to put something around it. Import the one you replace, as `.original`. It keeps getting better as ContentFlurry does:

```tsx theme/components/Shell.tsx
import type { DocumentProps } from "@contentflurry/theme-sdk";
import { Shell as Original } from "./Shell.original.tsx";

export function Shell(props: DocumentProps) {
  return <Original {...props} title={`${props.title} | Est. 1987`} />;
}
```

## Check it

```bash
npx contentflurry theme test
```

It draws every kind of page your site can have, once with everything filled in and once with as little as possible. It finds what's easy to miss:

- pages that fail
- pictures, links and buttons a screen reader can't name
- colors too faint to read

## If something breaks

Your site keeps showing the last version that worked, and the terminal says what's wrong, with the file and line.

## Write all of it

For a theme that shares nothing with another, or one for other people, start from a whole copy and set `theme: "./theme"` in your settings file:

```bash
cp -r node_modules/contentflurry/node_modules/@contentflurry/theme-starter theme
```

You can also ask Claude to change your theme. It proposes a new version, and you preview it under **Design** before anything changes.

Next: [draw a page](/docs/layouts).
