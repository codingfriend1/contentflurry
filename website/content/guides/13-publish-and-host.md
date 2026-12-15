---
title: Publish and host
section: Host
order: 17
summary: Run it on a small server, or export plain files to a free static host.
---
There are two ways to put your site online.

## A Node.js server

ContentFlurry needs only Node.js 24 or later and a folder: one process, one SQLite file, no database server. That fits a small VPS or a Node.js hosting plan, and keeps everything working: the admin, scheduled posts, forms, search and Claude.

Run it with `start`, which is made for servers:

```bash
pnpm contentflurry start ~/my-site
```

Unlike `dev`, it listens where the host tells it, stops cleanly when the host restarts it, and never prints a sign-in link into logs other people might read. Set these:

| Setting | For |
|---|---|
| `CONTENTFLURRY_PUBLIC_URL` | Your site's `https://` address. Passkeys, sign-in links, feeds and sitemaps use it, because behind a host's proxy the app itself only sees plain `http`. With an `https` address, sign-in cookies are only ever sent over `https`. |
| `PORT` or `CONTENTFLURRY_PORT` | The port to listen on. Most hosts set `PORT` for you. |
| `CONTENTFLURRY_HOST` | Where to listen. The default, `127.0.0.1`, is right behind your own web server; use `0.0.0.0` when the host's proxy connects from outside the machine. |
| `CONTENTFLURRY_DATA_DIR` | Where the database, images and backups live. Put it **outside** the folder you deploy, so a redeploy never replaces it. |
| `CONTENTFLURRY_SECRET` | A long random value for signing links. Keep it the same across restarts, or everyone is signed out. |

The quickest way to get all of these right is `pnpm contentflurry deploy ~/my-site`: it asks where the site will run, its address and where to keep its data, makes the secret, and prints the settings to paste and the steps for your host. To make just a secret, run `pnpm contentflurry secret`. Before going live, `pnpm contentflurry doctor --production ~/my-site` checks all of this. `start` runs the same checks and won't start if the secret is missing or guessable or the address isn't `https`, listing each problem with how to fix it. It also warns about a data folder a redeploy could wipe, and about misspelled setting names.

To sign in the first time (or after losing every passkey), open a terminal on the server and run:

```bash
pnpm contentflurry setup-link ~/my-site
```

It prints a one-time link to your public address. Open it, add a passkey, and from then on sign in with the passkey.

### On a VPS

Any small Linux server works. Install Node.js 24 and pnpm, copy the ContentFlurry folder and your site folder to it, run `pnpm install --frozen-lockfile`, then keep `start` running with your system's service manager (such as systemd) and put a web server in front for HTTPS. Caddy does HTTPS on its own with two lines:

```
example.com
reverse_proxy 127.0.0.1:4321
```

### On Hostinger

Hostinger's Business and Cloud plans can run Node.js apps ([their guide](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/)). Hostinger starts an app by running one JavaScript file, so give your site a small entry file like [`examples/demo/server.mjs`](https://github.com/codingfriend1/contentflurry/blob/main/examples/demo/server.mjs), which runs the demo at demo.contentflurry.com this way.

1. In hPanel, add a website and choose **Push your code, we host it (Node.js)**. Connect the GitHub repository that holds ContentFlurry and your site folder, or upload it as a zip.
2. Choose **Node.js 24**, the **pnpm** package manager and the **Other** app type.
3. Set the build script to `build` and the entry file to your site's entry file, for example `examples/demo/server.mjs`.
4. Add the settings above as environment variables: `CONTENTFLURRY_PUBLIC_URL` (your domain with `https://`), `CONTENTFLURRY_HOST=0.0.0.0`, a long random `CONTENTFLURRY_SECRET`, and a `CONTENTFLURRY_DATA_DIR` outside the website folder, such as `/home/<your-user>/my-site-data`.
5. Deploy, then sign in with `setup-link` from Hostinger's terminal (SSH).

Because the data folder is outside the website folder, your posts, images and backups stay put when you redeploy. We checked this on demo.contentflurry.com. Still, download a backup now and then.

## Encrypting the disk

ContentFlurry keeps its database, images and backups as ordinary files, and doesn't encrypt them itself. Disk encryption protects them if a disk is stolen, reused or thrown away. It doesn't protect them from someone who gets into the running server, so keep the server updated and its sign-in locked down too.

What hosts do differs, and can change. When we checked in December 2026:

| Host | Disks encrypted? |
|---|---|
| Hostinger VPS | Not by default, and neither are its backups or snapshots. You can [set it up yourself](https://www.hostinger.com/support/1583232-how-to-back-up-or-restore-a-vps-at-hostinger/). For its web hosting plans, ask support. |
| DigitalOcean | [Volumes are](https://docs.digitalocean.com/products/volumes/details/features/). A Droplet's own disk [isn't](https://www.digitalocean.com/security/shared-responsibility-model-droplets), so put the data folder on a Volume. |
| AWS (EBS) | When you [turn on encryption by default](https://docs.aws.amazon.com/ebs/latest/userguide/encryption-by-default.html) for your region. It applies to new disks, not existing ones. |
| Your own computer | Turn on FileVault on a Mac, BitLocker on Windows, or LUKS on Linux. |

For any other host, ask: "Is the disk my files are on encrypted at rest?" Backups you download need the same care.

`doctor --production` reminds you about this until you answer. Set `CONTENTFLURRY_DISK_ENCRYPTED` to `yes` or `no`; it only records your answer and changes nothing else.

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
