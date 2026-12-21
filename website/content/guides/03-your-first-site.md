---
title: Your first site
section: Getting started
order: 3
summary: Run it, set it up, and know what's in its folder.
---
In the folder that [the installer](/guides/install) made:

```bash
npm run dev
```

Your site is at [localhost:4321](http://localhost:4321), and its admin opens already signed in.

## Set it up

The admin asks for three things. Skip any of them for now, and **Home** reminds you.

1. **Your passkey**, to sign in again with your fingerprint, face or PIN.
2. **Your content.** Copy a WordPress site in, or start empty.
3. **Your site**: its name, what it's about and its time zone.

More is under **Settings → Site**:

- your logo and browser icon
- how dates look
- which page shows first
- how search engines show your site, or whether they should leave it out for now

## Write something

Open **Content → Posts** and choose **New post**. [Writing and publishing](/guides/writing-and-publishing) shows the rest.

## Sign in again

Go to [localhost:4321/admin](http://localhost:4321/admin). If you lose every passkey, this prints a new link:

```bash
npx contentflurry setup-link
```

## The settings file

```ts contentflurry.config.ts
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-editorial", // or theme-starter, or "./theme"
  plugins: [], // your own, such as "./plugins/cooked"
  content: {}, // your own content types
};
```

## The folder

| Path | What it is |
|---|---|
| `contentflurry.config.ts` | The settings file |
| `theme/`, `plugins/` | Your own, if you have them |
| `data/site.db` | Your content, people and settings |
| `data/media/` | Images |
| `data/backups/` | Backups |
| `package.json` | Which version of ContentFlurry you use |
| `server.js` | For hosts that start a site by running one file |

> **Never put `data/` somewhere public.** It holds drafts, names and sign-ins. Git leaves it out.
