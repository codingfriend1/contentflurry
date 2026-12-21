---
title: Your first site
section: Getting started
order: 3
summary: Make a site folder, run it, and sign in to its admin.
---
[Installing](/guides/install) makes your site's folder. Here's what's in it and how to use it.

## Run it

In your site's folder:

```bash
npm run dev
```

Your site is at http://localhost:4321, and its admin opens in your browser already signed in. If another site is using that address, it picks the next free one and tells you. To choose one yourself, set `CONTENTFLURRY_PORT=8080`.

## Set it up

The first time, the admin walks you through three short steps. You can leave any of them for later, and **Home** reminds you.

1. **Your passkey**, so you can sign in again with your fingerprint, face or device PIN.
2. **Your content**: copy a WordPress site in, or start with an empty one.
3. **Your site**: its name, what it's about, and its time zone.

## Site settings

**Settings → Site** has the rest:

- **Site name**, **tagline**, **logo** and **browser icon**. Until you choose an icon, browsers show ContentFlurry's.
- **Time zone** and **how dates look**. The time zone decides the day shown on a post, and the times you see in the admin.
- **Show this page first** puts a page of yours at your site's address instead of the theme's home page. Your posts are then listed where their addresses start, such as `/blog`.
- **Search engines**: a title, description and picture for your home page in search results and shared links, and a switch that asks search engines not to list your site while you build it.

These are saved like any other content, so you can try them as a draft, publish, and go back. Where posts, categories and tags live is under **Settings → Addresses**.

## Settings

`contentflurry.config.ts` holds the site's settings:

```ts
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-editorial",
  plugins: [],
  content: {},
};
```

`theme` can be a built-in theme (`@contentflurry/theme-editorial` or `@contentflurry/theme-starter`) or a folder of your own, like `"./theme"`.

## Sign in again later

Once you've added a passkey, go to http://localhost:4321/admin/login and choose **Sign in with a passkey**. The page shows your site's logo from its settings, or its name. If you ever lose every passkey, run this in your site's folder:

```bash
npx contentflurry setup-link
```

It prints a one-time link that signs you in as the owner so you can add a new one. Only someone who can run commands on the computer can do this, which is the point.

## What's in the folder

| Path | What it is |
|---|---|
| `contentflurry.config.ts` | Settings: theme, plugins, your own content types |
| `data/site.db` | The database: content, versions, people, settings |
| `data/media/` | Uploaded and imported images |
| `data/backups/` | Daily and manual backups |
| `theme/`, `plugins/` | Your own theme and plugins, if you have them |
| `package.json` | Which version of ContentFlurry the site uses |
| `server.js` | For hosts that start a site by running one file |

If you keep the folder in git, `data/` stays out of it. It holds drafts, names and sign-ins, so never put it somewhere public.
