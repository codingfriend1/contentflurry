---
title: Publish and host
section: Getting started
order: 6
summary: Put your site online, on a small server or as plain files.
---
| | A Node.js server | Plain files |
|---|---|---|
| What works | Everything | Pages only: no forms, search or admin online |
| Where you write | In the live admin | On your own computer |
| Cost | A small server or a hosting plan | Free on many hosts |

Most sites want a server. If you don't write code, [let Claude do this for you](/guides/build-with-claude).

## A Node.js server

You need Node.js 24.11 or newer and a folder. There's no database server.

```bash
npx contentflurry deploy                # prints your settings
npx contentflurry doctor --production   # checks that you're ready
npx contentflurry start                 # runs the site
```

### Settings

`deploy` works these out for you. Set them as environment variables:

```bash
CONTENTFLURRY_PUBLIC_URL=https://example.com

# Make one with: npx contentflurry secret
CONTENTFLURRY_SECRET=a-long-random-value

# Outside the folder you deploy
CONTENTFLURRY_DATA_DIR=/home/me/my-site-data
```

> **Keep the data folder outside the site's folder.** It holds your posts and images, and a new deploy could replace it.

Only when you need them:

| Setting | What it does |
|---|---|
| `PORT` | The port to listen on. Most hosts set it |
| `CONTENTFLURRY_HOST` | `0.0.0.0` when your host connects from another machine. It starts as `127.0.0.1` |
| `CONTENTFLURRY_PROXIES` | `1` when a network such as Cloudflare is in front of your site |

Keep the secret the same, or everyone is signed out.

### Sign in the first time

On the server, in your site's folder:

```bash
npx contentflurry setup-link
```

Open the link it prints and add a passkey. This also gets you back in if you lose every passkey.

### On a VPS

1. Install Node.js 24.
2. Copy your site's folder, without `node_modules` and `data`, and run `npm ci` in it.
3. Keep `npx contentflurry start` running with a service manager, such as systemd.
4. Put a web server in front for HTTPS. With [Caddy](https://caddyserver.com/docs/install), it's two lines:

```text Caddyfile
example.com
reverse_proxy 127.0.0.1:4321
```

> **Using Cloudflare or another network too?** [List its addresses in Caddy](https://caddyserver.com/docs/caddyfile/options#trusted-proxies), or all your visitors count as one person when the site limits repeated tries.

### On Hostinger

You need a plan that runs [Node.js apps](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/), **Premium** or higher.

1. In [Hostinger's dashboard](https://hpanel.hostinger.com/websites), choose **Create site**, then **Web App**.
2. Connect your GitHub repository, or upload a zip of the folder without `node_modules` and `data`.
3. Choose **Node.js 24**, **npm** and the **Other** app type. Set the entry file to `server.js`. There's nothing to build.
4. Add your settings as environment variables, with these two:

```bash
CONTENTFLURRY_HOST=0.0.0.0
CONTENTFLURRY_DATA_DIR=/home/YOUR-USER/my-site-data
```

5. Deploy. Then [turn on SSH](https://www.hostinger.com/support/1583645-how-to-enable-ssh-access-in-hostinger/), connect, and get your sign-in link. Put your domain in both places:

```bash
export PATH=/opt/alt/alt-nodejs24/root/usr/bin:$PATH
cd ~/domains/example.com/hbuilds/current/nodejs
node --env-file="$HOME/domains/example.com/hbuilds/config/.env" node_modules/.bin/contentflurry setup-link
```

> **A 503 on a site made before 0.13.1?** Change the last line of `server.js` to `main(["start", import.meta.dirname], process.env, process.version).then((code) => process.exit(code));`

Then [keep a copy of your backups off the server](/guides/backups#keep-a-copy-off-the-server).

### Let Cloudflare keep your pages

This is optional, and works with the free plan. Cloudflare keeps copies near your visitors, so pages open faster and a crowd hardly reaches your server.

1. [Add your website to Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/), and turn on **Proxied** for its [DNS record](https://dash.cloudflare.com/?to=/:account/:zone/dns/records).
2. Set `CONTENTFLURRY_PROXIES=1`.
3. In your admin, open **Settings → Cloudflare** and choose **Set it up**. It asks for your Zone ID and a [token](https://dash.cloudflare.com/profile/api-tokens) that can only clear copies.
4. Make the [Cache Rule](https://dash.cloudflare.com/?to=/:account/:zone/caching/cache-rules) it shows you.
5. Choose **Check it**.

When you publish, your site tells Cloudflare which pages changed. If it can't be reached, an old page can show for up to an hour.

The admin, drafts, searches and pages for members are never kept there. Cloudflare sees who visits, so say that in your privacy notice.

## Encrypt the disk

ContentFlurry doesn't encrypt its files. Disk encryption protects them if a disk is stolen or thrown away, but not from someone who gets into the running server.

What hosts did when we checked in December 2026:

| Host | Are disks encrypted? |
|---|---|
| Hostinger VPS | Not by default. [Set it up yourself](https://www.hostinger.com/support/1583232-how-to-back-up-or-restore-a-vps-at-hostinger/). For web hosting plans, ask support |
| DigitalOcean | [Volumes are](https://docs.digitalocean.com/products/volumes/details/features/), a Droplet's own disk [isn't](https://www.digitalocean.com/security/shared-responsibility-model-droplets) |
| AWS (EBS) | When you [turn it on](https://docs.aws.amazon.com/ebs/latest/userguide/encryption-by-default.html), for new disks |
| Your own computer | With FileVault, BitLocker or LUKS |

For another host, ask: "Is the disk my files are on encrypted at rest?" Then set `CONTENTFLURRY_DISK_ENCRYPTED` to `yes` or `no`, so `doctor` stops asking. It changes nothing else.

## Plain files

Write on your own computer, and export when you publish:

```bash
npx contentflurry export https://example.com

# To Cloudflare Pages, or upload dist to any static host
npx wrangler pages deploy dist --project-name my-site
```

`dist` then holds your live pages, images, styles, feeds, the sitemap and your redirects. Drafts and the admin stay home.

Cloudflare Pages and Netlify use its redirects and security headers as they are. This website is made this way.
