---
title: Share a plugin
section: Plugins
order: 46
summary: Publish it on npm, and anyone can add it to their site by its name.
---
`contentflurry new plugin` already made the `package.json`:

```json plugins/guestbook/package.json
{
  "name": "contentflurry-plugin-guestbook",
  "version": "1.0.0",
  "description": "A guestbook for every page.",
  "keywords": ["contentflurry-plugin"],
  "type": "module",
  "license": "MIT",
  "repository": "https://github.com/you/guestbook",
  "releases": [{ "version": "1.0.0", "changes": ["The first version."] }]
}
```

Check it, then publish from your plugin's folder. [Make an npm account](https://www.npmjs.com/signup) if you don't have one. The second command lists the files without publishing:

```bash
npm login
npm publish --dry-run
npm publish
```

Everything in the folder becomes public, so check that nothing private is in it.

## Get these right

- **`version`** is the same here and in your plugin. `npx contentflurry plugin test` tells you when they differ.
- **`keywords`** needs `contentflurry-plugin`, so people find it.
- **`releases`** is what owners read before they update, newest first.
- **`license`** and **`repository`** are what people see before they add it.

For a new version, raise both numbers, add to `releases` and publish again. Each owner sees what's new and decides.

## Limits

A site takes only the `.ts`, `.tsx` and `.js` files, with `plugin.tsx` or `plugin.ts` at the top: 50 files at most, and 256 KB in all. It never installs other packages, so import only your own files, the plugin SDK, and Preact in interactive parts.
