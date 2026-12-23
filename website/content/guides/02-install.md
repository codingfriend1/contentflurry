---
title: Install
section: Getting started
order: 2
summary: A running site on your computer, with one command.
---
Never used a terminal? [Let Claude do this for you](/guides/build-with-claude).

## Make a site

You need [Node.js](https://nodejs.org) 24.11 or newer.

```bash
npx create-contentflurry my-site
```

This makes a folder, starts the site and opens its admin in your browser. Nothing goes online. Press Ctrl+C to stop it.

To start it again:

```bash
cd my-site
npm run dev
```

Next: [your first site](/guides/your-first-site).

## Check that everything works

```bash
npx contentflurry doctor
```

It checks your Node.js version, settings and data folder, and says how to fix what it finds.

## Update

**Site health** says which version of ContentFlurry your site runs.

1. Open **Site health → Updates**. Turn on **Check for new versions**, and **Home** tells you when there's one.
2. Read what's new, and choose **Update**.

Your site makes a backup, switches over, and checks that your pages, theme and plugins still work. If a check fails, it goes back to the version you had and says why. Visitors may wait a few seconds.

> **Checking is off until you turn it on**, because your site then asks npm once a day. npm sees your server's address, and nothing about you or your visitors.

In the Claude desktop app, [update the extension](/guides/claude-desktop#install-the-extension) instead.

### Update it yourself

Make a backup first, since an older version may not open the new database. Then, in your site's folder:

```bash
npm install --save-exact contentflurry@latest
npx contentflurry plugin test   # if you have plugins of your own
npx contentflurry theme test    # if you have a theme of your own
```

Restart the site. If it's deployed from GitHub, do this on your computer, push the change and deploy.

### What an update may change

An update is made to keep what you wrote, what your site collected and what you approved. We also aim to keep your plugins and themes working. This is how we work after 0.26.0. It's a goal, [not a guarantee](/disclaimer):

- **We say so before an old way ends**, and plan to keep it for at least one more version.
- **Small updates shouldn't need anything from you**, such as 0.27.1 to 0.27.2. An old way ends only in a middle step, such as 0.27 to 0.28.
- **Every version is tried first.** We fill a site with the version before, update it, and check that its pages read the same.

A plugin that wants to do more than you allowed waits until you say yes.
