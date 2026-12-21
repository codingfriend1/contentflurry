---
title: Install
section: Getting started
order: 2
summary: Get ContentFlurry running on your computer in a few minutes.
---
Never used a terminal? [Let Claude do all of this for you](/guides/build-with-claude).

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

**Site health → Updates** in the admin shows the version you run. Turn on **Check for new versions** there, and Home tells you when there's a newer one, what's new and whether it fixes a security problem. We recommend it. It's off until you turn it on, because your site then asks npm once a day for the newest version number. Nothing about you or your visitors is sent, but npm sees your server's address. Nothing is installed until you say so.

When there's a newer version, choose **Update** on that page. Your site asks for your passkey, then:

1. Downloads the new version from npm into its data folder. Your site keeps running, and the version you have isn't touched.
2. Makes a backup. You'll find it under **Backups** as "Taken before an update".
3. Switches over and checks that your home page, the admin and a few other pages still open, and that your theme and the plugins you turned on still work. Visitors may wait a few seconds.
4. If a check fails, goes back to the version and the data you had, and tells you why. When it's a plugin or your theme, it names it, so you can ask Claude to fix it and then try again.

The new version stays in use when the site restarts, and also if you deploy your site's folder again with an older version in it. Once that folder has the same version or a newer one, the folder's version is used.

The button needs npm, which comes with Node.js, and a server that can reach registry.npmjs.org. In the Claude desktop app, ContentFlurry is updated with its extension instead.

### What an update may change

Before you press Update, the page lists what's new and says whether the way your data is stored changes. An update is made to keep what you wrote, what your site collected and what you approved. It makes a backup first, in case something goes wrong.

We also aim to keep your plugins and themes working. This is how we work on every version after 0.26.0. It's a goal, [not a guarantee](/disclaimer):

- **We say so before an old way ends.** When there's a new way to do something, we plan to keep the old way for at least one more version. What's new in an update says what's changing, what to write instead and the version that stops accepting the old way.
- **Small updates shouldn't need anything from you**, such as from 0.27.1 to 0.27.2. We end an old way only in a step of the middle number, such as from 0.27 to 0.28, and what's new says so.
- **Every version is tried on a site first.** We install the version before it, fill a site with posts, comments, plugins, a theme and hearts, update it, and check that its pages read the same.

One thing can still ask for you: a plugin that wants to do more than you allowed waits until you say yes.

### Update it yourself

Make a backup first (in the admin, under **Site health → Backups**), because an update can change the database in a way an older version can't open. Then, in your site's folder:

```bash
npm install --save-exact contentflurry@latest
```

Stop the site and start it again to use the new version. If you have plugins or a theme of your own, run `npx contentflurry plugin test` and `npx contentflurry theme test` before that, since nothing goes back by itself here. If your site is deployed from GitHub, run the command on your own computer instead, push the change and deploy.

If you start an older version on a database that a newer one has changed, ContentFlurry stops and tells you, instead of risking your content.

## Run it from the source

To work on ContentFlurry itself, see [Contribute](/guides/contribute).

Next: [your first site](/guides/your-first-site).
