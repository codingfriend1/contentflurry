# ContentFlurry

**A WordPress alternative built with security in mind.** Open source, on Node.js and SQLite.

- **Structured content**: say what your site holds, and get an editor, pages and an API for it
- **Sandboxed plugins and themes**, with permissions you approve
- **Fast pages**, cached until their content changes
- **Made to be built and run with AI**: Claude proposes, and you approve
- **Yours**: it runs on one small server, with no database to set up

**[Website](https://contentflurry.com)** · **[Docs](https://contentflurry.com/docs)** · **[Learn it in 20 minutes](https://contentflurry.com/docs/learn-in-20-minutes)** · **[GitHub](https://github.com/codingfriend1/contentflurry)**

## Start a site

With Node.js 24.11 or newer:

```bash
npx create-contentflurry my-site
```

It makes a folder, starts the site on your computer and opens its admin. **Don't code?** [Claude can build it with you](https://contentflurry.com/guides/build-with-claude).

## Commands

In your site's folder:

| Command | What it does |
|---|---|
| `npx contentflurry dev` | Run the site on this computer |
| `npx contentflurry import https://example.com` | Copy a WordPress site in |
| `npx contentflurry export https://example.com` | Write the site as plain files, for a host without Node.js |
| `npx contentflurry deploy` | Get the settings and steps to put it online |
| `npx contentflurry new theme starter` | Start a theme that changes only parts of Starter, or of `editorial` |
| `npx contentflurry theme copy` | List that theme's files, or copy the one you name, to change it |
| `npx contentflurry theme test` | Draw every kind of page with your theme and check them |
| `npx contentflurry new plugin guestbook` | Start a plugin of your own, with an example and a test |
| `npx contentflurry plugin test` | Check your plugins and run their tests |
| `npx contentflurry types` | Write what your content holds, so a code editor suggests and checks its fields |
| `npx contentflurry doctor` | Check everything, and how to fix what's wrong |
| `npx contentflurry help` | See every command |

[Every command](https://contentflurry.com/docs/commands)

## Good to know

It's an early build, and things can still change between versions. [What an update may change](https://contentflurry.com/guides/install#what-an-update-may-change). It's under the [MIT license](https://github.com/codingfriend1/contentflurry/blob/main/LICENSE) and comes “as is”, [without warranty](https://contentflurry.com/disclaimer). It isn't affiliated with or endorsed by WordPress.
