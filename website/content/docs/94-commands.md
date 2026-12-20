---
title: Commands
section: Reference
order: 94
summary: What you can type in a terminal, in your site's folder.
---
```bash
npx contentflurry dev --open
```

## While you build

| Command | What it does |
|---|---|
| `contentflurry dev` | Runs the site on your computer. `--open` opens its admin |
| `contentflurry new theme starter` | Makes a theme that builds on `starter` or `editorial` |
| `contentflurry theme copy` | Lists that theme's files. Add a name to copy one, so you can change it |
| `contentflurry theme test` | Draws every kind of page and checks them |
| `contentflurry new plugin guestbook` | Makes a plugin that works, with a test |
| `contentflurry plugin test` | Checks your plugins and runs their tests. Add a name for one |
| `contentflurry types` | Writes `contentflurry-types.d.ts`, so your editor knows your fields |
| `contentflurry doctor` | Finds what's wrong. `--production` checks it as a live site |

## Getting online

| Command | What it does |
|---|---|
| `contentflurry start` | Runs the site for visitors |
| `contentflurry deploy` | Asks a few questions, then gives you the settings and steps |
| `contentflurry export https://example.com` | Writes the site as plain files for any web host. `--out` says where |
| `contentflurry secret` | Prints a value for `CONTENTFLURRY_SECRET` |

## Moving and rescuing

| Command | What it does |
|---|---|
| `contentflurry import https://old.example` | Copies a WordPress site in, from its address or an export file. `--drafts`, `--no-comments`, `--no-addresses` and `--no-images` leave things out |
| `contentflurry recover` | Brings a lost site back from your backups |
| `contentflurry setup-link` | Prints a link to sign in as the owner, also when you lost your passkey |
| `contentflurry help` | Lists all of these |

Put `npx` in front, unless it's in a script in `package.json`.
