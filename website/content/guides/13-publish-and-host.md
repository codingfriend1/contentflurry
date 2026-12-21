---
title: Publish and host
section: Getting started
order: 6
summary: Run it on a small server, or export plain files to a free static host.
---
Your site starts on your own computer, where only you can see it. There are two ways to put it online:

- **On a server that runs Node.js.** Everything works. This is what most sites want.
- **As plain files**, for free. You write on your own computer, and the live site has no forms, search or admin.

## A Node.js server

ContentFlurry needs only Node.js 24 or later and a folder: one process, one SQLite file, no database server. That fits a small VPS (a server you rent and look after yourself) or a Node.js hosting plan, and keeps everything working: the admin, scheduled posts, forms, search and Claude.

Run it with `start`, which is made for servers. Like every command here, it runs in your site's folder:

```bash
npx contentflurry start
```

Unlike `dev`, it listens where the host tells it, stops cleanly when the host restarts it, and never prints a sign-in link into logs other people might read. When it's told to stop, it takes no new requests, and open ones and jobs such as sending an email get 8 seconds to finish. What hasn't started by then waits for the next start. Set these:

| Setting | For |
|---|---|
| `CONTENTFLURRY_PUBLIC_URL` | Your site's `https://` address. Passkeys, sign-in links, feeds and sitemaps use it, because behind a host's proxy the app itself only sees plain `http`. With an `https` address, sign-in cookies are only ever sent over `https`. A visit to the same name with or without `www.` is sent to this address, so search engines see one site. |
| `PORT` or `CONTENTFLURRY_PORT` | The port to listen on. Most hosts set `PORT` for you. |
| `CONTENTFLURRY_HOST` | Where to listen. The default, `127.0.0.1`, is right behind your own web server; use `0.0.0.0` when the host's proxy connects from outside the machine. |
| `CONTENTFLURRY_PROXIES` | How many services with a public address stand between visitors and your own web server. Leave it out unless you use a content delivery network; with one, such as Cloudflare, it's `1`. Limits on repeated tries count visitors by address, and this tells your visitors and that network apart. |
| `CONTENTFLURRY_DATA_DIR` | Where the database, images and backups live. Put it **outside** the folder you deploy, so a redeploy never replaces it. |
| `CONTENTFLURRY_SECRET` | A long random value for signing links. Keep it the same across restarts, or everyone is signed out. |

The quickest way to get all of these right is `npx contentflurry deploy`: it asks where the site will run, its address and where to keep its data, makes the secret, and prints the settings to paste and the steps for your host. To make just a secret, run `npx contentflurry secret`. Before going live, `npx contentflurry doctor --production` checks all of this. `start` runs the same checks and won't start if the secret is missing or guessable or the address isn't `https`, listing each problem with how to fix it. It also warns about a data folder a redeploy could wipe, and about misspelled setting names.

To sign in the first time (or after losing every passkey), open a terminal on the server and run:

```bash
npx contentflurry setup-link
```

It prints a one-time link to your public address. Open it, add a passkey, and from then on sign in with the passkey. Run it with the same settings the site has: where the secret is set only in your host's panel, set `CONTENTFLURRY_SECRET` in the terminal too, or it says so instead of printing a link the site would turn away.

### On a VPS

Any small Linux server works. Install Node.js 24, copy your site's folder to it without `node_modules` and `data`, run `npm ci` in it, then keep `start` running with your system's service manager (such as systemd) and put a web server in front for HTTPS. Caddy does HTTPS on its own with two lines:

```
example.com
reverse_proxy 127.0.0.1:4321
```

Your site compresses pages, styles and scripts itself, so the web server in front needn't.

With a content delivery network in front of Caddy, also [list its addresses as trusted proxies](https://caddyserver.com/docs/caddyfile/options#trusted-proxies). Otherwise Caddy leaves out who the visitor was, and everyone counts as one person for the limits on repeated tries.

Pages anyone can open say that a network in front of your site may keep them for a minute, which most hosts' networks do. Browsers ask each time whether a page changed, and get a short answer when it hasn't. Pages for members or your team, the admin and anything for someone signed in are never kept.

### Let Cloudflare keep your pages

This is optional, and works with Cloudflare's free plan. If your site goes through Cloudflare, it can keep copies of your pages near your visitors. They open faster, and a sudden crowd hardly reaches your server.

1. Your website has to be [in Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/), with **Proxied** turned on for its [DNS record](https://dash.cloudflare.com/?to=/:account/:zone/dns/records). Set `CONTENTFLURRY_PROXIES` to `1`.
2. In your admin, open **Settings → Cloudflare** and choose **Set it up**. It asks for your website's Zone ID, and a [token](https://dash.cloudflare.com/profile/api-tokens) that can only clear copies.
3. It then shows a [Cache Rule](https://dash.cloudflare.com/?to=/:account/:zone/caching/cache-rules) to make in Cloudflare, with the text to paste. Cloudflare keeps no pages until it's there.
4. Choose **Check it**. Your site looks at itself from outside, and says what's still missing.

When you publish, change or remove something, your site tells Cloudflare within a second or so. Only the pages it touches are fetched again. If Cloudflare can't be reached, your site keeps trying and tells you on the dashboard. No page stays longer than an hour, so that's the longest an old one can show. The same goes for a picture you've taken off the site.

Your admin, drafts, searches and what signed-in members see are never kept there. Pages with [a part that changes by itself](/docs/interactive-parts#parts-that-change-by-themselves) are kept only until that part is due.

Cloudflare sees who visits, as any service in front of your site does. Say so in your privacy notice.

### On Hostinger

Claude can do all of this for you: [follow the steps for people who don't code](/guides/build-with-claude). By hand, it goes like this.

Hostinger's web and cloud plans run Node.js apps ([their guide](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) says which). You need **Premium** or higher for SSH, which step 5 uses. Hostinger starts an app by running one JavaScript file. Your site has one ready: `server.js`.

1. In [Hostinger's dashboard](https://hpanel.hostinger.com/websites), open **Websites**, choose **Create site** and then **Web App**. Choose **Import your Git repository** to connect the GitHub repository that holds your site's folder, or **Upload your files** for a zip of the folder without `node_modules` and `data`.
2. Choose **Node.js 24**, the **npm** package manager and the **Other** app type.
3. Set the entry file to `server.js`. There's nothing to build. Hostinger loads it with `require()`, so a site made before 0.13.1 needs its last line changed to `main(["start", import.meta.dirname], process.env, process.version).then((code) => process.exit(code));`, or the site answers 503.
4. Add the settings above as environment variables: `CONTENTFLURRY_PUBLIC_URL` (your domain with `https://`), `CONTENTFLURRY_HOST=0.0.0.0`, a long random `CONTENTFLURRY_SECRET`, and a `CONTENTFLURRY_DATA_DIR` outside the website folder, such as `/home/<your-user>/my-site-data`.
5. Deploy. Then [turn on SSH](https://www.hostinger.com/support/1583645-how-to-enable-ssh-access-in-hostinger/) and connect to it, and run this with your domain in both places. It reads the settings from step 4, and prints the link to sign in with:

   ```bash
   export PATH=/opt/alt/alt-nodejs24/root/usr/bin:$PATH; cd ~/domains/example.com/hbuilds/current/nodejs && node --env-file="$HOME/domains/example.com/hbuilds/config/.env" node_modules/.bin/contentflurry setup-link
   ```

Because the data folder is outside the website folder, your posts, images and backups stay put when you redeploy. Still, [keep a copy of your backups off the server](/guides/backups#keep-a-copy-off-the-server).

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
npx contentflurry export https://example.com
```

This writes every published page as HTML, plus your theme's styles and fonts, images, the sitemap, the feeds, `llms.txt`, a `404.html`, a `_redirects` file with every old address, and a `_headers` file with the site's security headers. Drafts, the admin and anything server-only are left out, and themes hide their search box.

It goes in the site's `dist` folder, or the one you give with `--out`. Each export replaces the last one. A folder with anything else in it is left alone, and you're asked to choose another.

Upload `dist` to any static host. On **Cloudflare Pages**, for example:

```bash
npx wrangler pages deploy dist --project-name my-site
```

Cloudflare Pages and Netlify read `_redirects` and `_headers` as they are. You keep writing in the admin on your own computer, and export again whenever you publish.

This site is made that way: written in ContentFlurry, exported, and served as plain files.
