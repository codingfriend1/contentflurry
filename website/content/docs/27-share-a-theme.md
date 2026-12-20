---
title: Share a theme
section: Themes
order: 27
summary: Publish it on npm, and anyone can try it on their site by its name.
---
1. **Make it whole.** A theme with `extends` can't be shared, so start from [a whole copy](/docs/first-theme#write-all-of-it).
2. **Say what it is** in `theme.json`:

```json theme/theme.json
{
  "id": "harbor",
  "name": "Harbor",
  "description": "Calm pages for small clubs.",
  "version": "1.0.0",
  "releases": [{ "version": "1.0.0", "changes": ["The first version."] }]
}
```

3. **Add a `package.json`** next to it:

```json theme/package.json
{
  "name": "contentflurry-theme-harbor",
  "version": "1.0.0",
  "description": "Calm pages for small clubs.",
  "keywords": ["contentflurry-theme"],
  "license": "MIT",
  "repository": "https://github.com/you/harbor"
}
```

4. **Publish it.** [Make an npm account](https://www.npmjs.com/signup) if you don't have one. The second command lists the files without publishing:

```bash
npm login
npm publish --dry-run
npm publish
```

Everything in the folder becomes public, so check that nothing private is in it.

## Get these right

- **`id`** keeps owners' settings, so never change it. Use only letters and digits, and not the one of the theme you copied.
- **`version`** has to be the same in both files.
- **`keywords`** needs `contentflurry-theme`, so people find it.
- **`releases`** is what owners read before they update, newest first.

For a new version, raise both numbers, add to `releases` and publish again. Each owner decides when to take it.

## Limits

A site takes your `.tsx`, `.ts`, `.jsx` and `.js` files, `styles.css`, `theme.json` and the `.woff2` files in `fonts/`, with `index.tsx` at the top.

- 200 files, 1 MB in all, and 12 fonts of up to 512 KB each.
- Only your own files, Preact and the theme SDK can be imported. A site never installs other packages.
- Link your stylesheet exactly as `<link rel="stylesheet" href="/_theme/styles.css" />`, and the site adds a fingerprint, so browsers keep it until it changes.
