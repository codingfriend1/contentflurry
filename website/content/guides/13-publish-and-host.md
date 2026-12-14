---
title: Publish and host
section: Host
order: 13
summary: Run it on a small server, or export plain files to a free static host.
---
There are two ways to put your site online.

## A small server

ContentFlurry needs only Node.js and a folder: one process, one SQLite file, no database server. A small virtual server is plenty. Run it behind a web server that handles HTTPS (like Caddy), and set:

| Setting | For |
|---|---|
| `CONTENTFLURRY_PUBLIC_URL` | Your site's address, used in feeds, sitemaps and links |
| `CONTENTFLURRY_PORT` | The port it listens on (default 4321) |
| `CONTENTFLURRY_DATA_DIR` | Where data lives (default: `data` in the site folder) |
| `CONTENTFLURRY_SECRET` | A long random value for signing links |

This keeps everything working: the admin, scheduled posts, forms, search and Claude.

> A packaged production server and update command are on the roadmap. Until then, this is for people comfortable running a Node.js app.

## Plain files on a static host

If your site doesn't need forms or search on the live site, export it:

```bash
pnpm contentflurry export https://example.com ~/my-site --out ~/my-site/dist
```

This writes every published page as HTML, plus your theme's styles and fonts, images, the sitemap, the feed, a `404.html`, a `_redirects` file with every old address, and a `_headers` file with the site's security headers. Drafts, the admin and anything server-only are left out, and themes hide their search box.

Upload `dist` to any static host. On **Cloudflare Pages**, for example:

```bash
npx wrangler pages deploy ~/my-site/dist --project-name my-site
```

Cloudflare Pages and Netlify read `_redirects` and `_headers` as they are. You keep writing in the admin on your own computer, and export again whenever you publish.

This site is made that way: written in ContentFlurry, exported, and served as plain files.
