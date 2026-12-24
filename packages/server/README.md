# The server

Puts a site together from its folder, and answers every request.

```ts
const site = await createSite("./my-site", readEnv(process.env), log);

site.app.fetch(request); // a Hono app
site.broker;             // the same site, from code
site.close();
```

Everything runs in one Node.js process. There's no database server, queue or cache to set up beside it.

## Folders

| | |
| --- | --- |
| `middleware/` | What every request goes through: the log, headers, size limits, who's asking, errors |
| `public/` | Pages, feeds, files and previews |
| `members/` | Members' own pages, comments, subscribing, and the letters they get |
| `web-api/` | The web API, its OpenAPI description, and `/mcp` for AI agents |
| `extensions/` | Themes and plugins: from npm, from the site's folder, and their forms, hooks and jobs |
| `background/` | What runs by itself: timers, chores, email, webhooks, backups off the server, the CDN, updates |

## Opening a site

[`createSite`](src/site.ts) reads the settings file, loads the plugins and theme, opens the database and gives every part what it needs. If a content type changed since last time, it backs up and brings what's saved in line with it. Then it starts the timers. [`folder-plugins.ts`](src/extensions/folder-plugins.ts) loads the plugins in the site's folder, and [`shelf.ts`](src/extensions/shelf.ts) lists the themes and plugins that come with ContentFlurry.

The address, secret and data folder come from the environment, listed in [`env.ts`](../core/src/config/env.ts). `contentflurry start` refuses to run with a missing or weak secret, and says how to fix it.

The fourth argument has one option for each part. Leave one out for the usual, give `false` to turn it off, or give a function in place of how it reaches the world, for tests:

```ts
// The demo: nothing a visitor could aim at someone else.
createSite(dir, env, log, {
  backups: false,
  errorLog: false,
  confirm: false,
  webhooks: false,
  outside: false, // plugins' requests to other services
  mail: false,
  cdn: false,
});

// A test: email goes nowhere, npm is a stand-in.
createSite(dir, env, log, {
  mail: async (account, letter) => null,
  updates: { version: "0.4.1", npm: fakeNpm },
});
```

`updates` is only for where ContentFlurry itself comes from npm: without it, the admin offers no updates, also not of themes and plugins from npm. `contentflurry export` uses `staticSite: true`, and `contentflurry dev` uses `showErrors` and `onFolderChange`.

## A request

[`answerRequests`](src/requests.ts) lists who answers, in order. Each step answers, or hands it on. The first three, and the https and private-page headers, are from the [middleware library](../../libraries/middleware/README.md):

1. **The visitor's address** is worked out, passing over only the proxies the owner named.
2. **The log** gets one line, with the address shortened and no query.
3. **Compression** of what goes back, for a browser that takes it and nobody signed in (D-195).
4. **Size limits** apply: 64 KB, or 110 MB for someone signed in to the admin.
5. **Previews**, at `/_preview` ([`previews.ts`](src/public/previews.ts)), for whoever has a signed link.
6. **The admin**, from [its own package](../admin/README.md).
7. **Members** signing in, their account and comments.
8. **The web API** at `/api/v1`, and **AI agents** at `/mcp`. Both take the same keys. `/mcp` also takes the tokens of apps someone let in with OAuth ([`web-api/oauth.ts`](src/web-api/oauth.ts), D-252), which work as Claude for that person. `/api/v1/openapi.json` also opens for someone signed in to the admin.
9. **Forms of plugins**, at `/_p/<plugin>/<route>`, ten a minute for each visitor.
10. **Files** ([`site-files.ts`](src/public/site-files.ts)): the theme's styles, fonts and scripts, and images. An image nothing live uses answers 404.
11. **Feeds**, the sitemap, `robots.txt` and `llms.txt` ([`feeds.ts`](src/public/feeds.ts)).
12. **Search and pages** ([`pages.ts`](src/public/pages.ts)), from the [renderer](../render/README.md).

Each is its own Hono app, as in [Hono's docs](https://hono.dev/docs/guides/best-practices): a function takes what it needs and gives back the app, which `answerRequests` mounts in order, such as `app.route("/", siteFeeds({ renderer, answers }))`. Two things they share:

| | |
| --- | --- |
| [`who`](src/middleware/who-asks.ts) | Who a request is from: `member`, `groups`, `visitor` or someone on the `team` |
| [`answers`](src/middleware/answers.ts) | How a page goes out: its address, who may keep a copy, and the headers |

Anything thrown on the way ends up in [`errors.ts`](src/middleware/errors.ts). Scripts get [Problem Details](https://www.rfc-editor.org/rfc/rfc9457), and people get a page. An error nobody expected shows only a reference. What happened is in the log under it, with secrets and addresses removed.

## What it does by itself

Most are in [`chores.ts`](src/background/chores.ts). Each is one line with `timers.every(wait, name, run)`, which never runs the same thing twice at once and tries again next time when it fails. A job that does one thing after another looks at `timers.ending` before the next, and at `timers.closing` after waiting, since the database may be closed. Something nobody waits for goes in `timers.track`, so stopping the site waits for it.

| | |
| --- | --- |
| Scheduled posts | every 30 seconds |
| Webhooks, and what plugins do by themselves | every 5 seconds |
| Email | every 10 seconds |
| Tidying up, the daily backup, sending backups elsewhere | looked at every hour |

What has to be sent or done waits in the database, saved together with the change that caused it. So nothing is lost when the server stops halfway, and it's tried again later if the other side doesn't answer.

## Reaching other servers

A site contacts nobody until its owner asks it to. An address someone typed is only reached when it's a public one, checked as the connection is made, and redirects aren't followed. That's in [the outbound library](../../libraries/outbound/README.md).

| | |
| --- | --- |
| [`mail.ts`](src/background/mail.ts) | The owner's email account |
| [`webhooks.ts`](src/background/webhooks.ts) | Signed messages to other tools |
| [`offsite.ts`](src/background/offsite.ts), [storage](../../libraries/storage/README.md) | Backups, locked before they leave |
| [`cdn.ts`](src/background/cdn.ts) | Telling Cloudflare which pages changed |
| [`updates.ts`](src/background/updates.ts) | Whether npm has a newer ContentFlurry |
| [`extensions/`](src/extensions/README.md) | Themes and plugins from npm |
