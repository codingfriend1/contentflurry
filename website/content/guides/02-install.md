---
title: Install
section: Get started
order: 6
summary: Get ContentFlurry running on your computer in a few minutes.
---
## What you need

**Node.js 24.11 or newer.** Check with `node --version`. Get it from [nodejs.org](https://nodejs.org).

## Make a site

```bash
npx create-contentflurry my-site
```

This makes a folder called `my-site`, installs ContentFlurry in it, starts the site on your computer and opens its admin in your browser. Nothing goes online. `npx` comes with Node.js, and asks before it downloads the installer the first time.

The admin walks you through setting up your site, starting with a passkey (Face ID, Touch ID, Windows Hello or a phone), so you can sign in next time without the terminal.

Press Ctrl+C in the terminal to stop the site. To start it again:

```bash
cd my-site
npm run dev
```

The installer never changes a folder that already has files in it. Add `--no-start` to make the site without starting it. It also works with `pnpm dlx create-contentflurry`.

## Check everything works

In your site's folder:

```bash
npx contentflurry doctor
```

`doctor` checks your Node.js version, the site's settings file, the environment and the data folder, and tells you how to fix anything it finds.

## Update

**Site health → Updates** in the admin shows the version you run. Turn on **Check for new versions** there, and Home tells you when there's a newer one, what's new and whether it fixes a security problem. We recommend it. It's off until you turn it on, because your site then asks npm once a day for the newest version number. Nothing about you or your visitors is sent, but npm sees your server's address. Nothing is installed by itself.

To update, first download a backup (in the admin, under **Site health → Backups**), because an update can change the database in a way an older version can't open. Then, in your site's folder:

```bash
npm install --save-exact contentflurry@latest
```

Stop the site and start it again to use the new version. If your site is deployed from GitHub, run the command on your own computer instead, push the change and deploy.

## Run it from the source

To work on ContentFlurry itself, see [Contribute](/guides/contribute).

Next: [your first site](/guides/your-first-site).
