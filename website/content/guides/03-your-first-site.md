---
title: Your first site
section: Get started
order: 7
summary: Make a site folder, run it, and sign in to its admin.
---
A ContentFlurry site is a folder with a settings file, `contentflurry.config.ts`. Everything else (the database, images and backups) is created inside it, in `data/`.

## Create the folder

```bash
mkdir ~/my-site
```

Add `~/my-site/contentflurry.config.ts`:

```ts
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-editorial",
  plugins: [],
  types: {},
};
```

`theme` can be a built-in theme (`@contentflurry/theme-editorial` or `@contentflurry/theme-starter`) or a folder of your own, like `"./theme"`.

## Run it

From the ContentFlurry folder:

```bash
pnpm contentflurry dev ~/my-site
```

Your site is at http://localhost:4321 and the terminal prints a sign-in link for the admin. To use another port, set `CONTENTFLURRY_PORT=8080`.

## Sign in again later

Once you've added a passkey, go to http://localhost:4321/admin/login and choose **Sign in with a passkey**. If you ever lose every passkey, run:

```bash
pnpm contentflurry setup-link ~/my-site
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
