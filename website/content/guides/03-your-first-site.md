---
title: Your first site
section: Get started
order: 7
summary: Make a site folder, run it, and sign in to its admin.
---
[Installing](/guides/install) makes your site's folder. Here's what's in it and how to use it.

## Run it

In your site's folder:

```bash
npm run dev
```

Your site is at http://localhost:4321, and its admin opens in your browser already signed in. If another site is using that address, it picks the next free one and tells you. To choose one yourself, set `CONTENTFLURRY_PORT=8080`.

## Settings

`contentflurry.config.ts` holds the site's settings:

```ts
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-editorial",
  plugins: [],
  types: {},
};
```

`theme` can be a built-in theme (`@contentflurry/theme-editorial` or `@contentflurry/theme-starter`) or a folder of your own, like `"./theme"`.

## Sign in again later

Once you've added a passkey, go to http://localhost:4321/admin/login and choose **Sign in with a passkey**. If you ever lose every passkey, run this in your site's folder:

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
