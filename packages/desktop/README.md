# The Claude desktop extension

A whole site inside the Claude desktop app. The app has Node.js in it, so there's nothing else to install.

```bash
pnpm build:extension   # makes dist/contentflurry.mcpb
```

People get it from [contentflurry.com](https://contentflurry.com/guides/claude-desktop). `pnpm website:release` builds it and the website together, so the download is never older than the docs beside it.

When Claude starts it, [`start.ts`](src/start.ts) opens the site in the chosen folder, serves it on this computer only, and offers Claude the [AI tools](../mcp/README.md). A new folder gets a settings file first. It's `Documents/ContentFlurry` unless someone chooses another.

Claude can open the admin for the person, already signed in. The link goes straight to the browser, so Claude never sees it.

[`manifest.json`](extension/manifest.json) is what the app shows before installing.
