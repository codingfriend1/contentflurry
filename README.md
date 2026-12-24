# ContentFlurry

**A WordPress alternative built with security in mind.** Open source, on Node.js and SQLite. It keeps what people like about WordPress: you own it, it runs on cheap hosting, and you don't need to code to run a site.

- **Structured content** stored as typed data, not HTML blobs
- **Sandboxed plugins and themes** with permissions you can read before installing
- **Fast pages**, cached until their content changes
- **An admin for everyone**, with drafts, and previews on the real site
- **AI agents as accountable users** that propose changes for human approval through MCP
- **Runs on one small server** with SQLite; a CDN is optional

**[Website and guides](https://contentflurry.com)** · **[Docs for developers](https://contentflurry.com/docs)** · **[npm](https://www.npmjs.com/package/contentflurry)**

## Status

New, and already running a real blog with subscribers and comments. It's ready for blogs and small sites. It hasn't had an outside security audit yet, and it comes [without warranty](https://contentflurry.com/disclaimer).

- Writing: a visual editor with autosave, drafts of live pages, previews, scheduling, history and compare
- Design: two themes with settings and a live preview, menus, and themes of your own
- Plugins: sandboxed, with permissions the owner approves, and five to start with: a contact form, related posts, hearts and stars, reader statistics and Mailchimp
- People: passkeys, roles down to single fields, teams, access that ends, and an activity log
- Claude: its own account that proposes changes, within the limits of the person it works for
- Other tools: a web API with keys, and signed webhooks
- Members: accounts for visitors with no passwords, comments, and pages only they can open
- Subscribers: people get your new posts by email, from your own mail account
- Email, through a mail account you already have: invites, and a note when something needs you
- Moving and keeping: WordPress import and export, daily backups, updates from the admin, and export to plain files

The [roadmap](docs/roadmap.md) has the full list, and what comes next.

## Start a site

**Don't code?** Claude can build your site and put it online: [follow the steps](https://contentflurry.com/guides/build-with-claude).

With Node.js 24.11 or newer:

```bash
npx create-contentflurry my-site
```

It installs ContentFlurry in a new folder, starts the site on your computer and opens its admin. See the [install guide](https://contentflurry.com/guides/install).

## Build on it

Say what your site holds, and you get an editor, pages and an API for it:

```ts
// contentflurry.config.ts
recipes: {
  route: "/recipes/:slug",
  titleField: "title",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ from: "title", unique: true, required: true }),
    minutes: f.int({ indexed: true }),
    body: f.richText(),
  },
},
```

Find it the same way in themes and plugins:

```ts
const quick = await content.recipes.find({
  query: { minutes: { $lte: 20 } },
  sort: { minutes: 1 },
  limit: 3,
});
```

Add a feature with a plugin, in one file that runs in a sandbox:

```tsx
export default definePlugin({
  name: "welcome",
  version: "1.0.0",
  description: "Welcomes people to each post.",
  widgets: {
    hello: {
      areas: ["article.start"],
      render: ({ doc }) => <p>Enjoy “{doc?.title}”!</p>,
    },
  },
});
```

And reach it from anywhere:

```bash
curl -H "Authorization: Bearer YOUR_KEY" https://example.com/api/v1/content/recipes
```

**[Learn it in 20 minutes](https://contentflurry.com/docs/learn-in-20-minutes)** · [Building blocks](https://contentflurry.com/docs/building-blocks) · [Examples to copy](https://contentflurry.com/docs/class-sign-up) · [Reference](https://contentflurry.com/docs/plugin-api) · [OpenAPI](https://contentflurry.com/openapi.json)

## Try it in the Claude desktop app

[Download the extension](https://contentflurry.com/downloads/contentflurry.mcpb), open it, and choose a site folder. There's nothing else to install. Ask Claude something like "What can you do with my ContentFlurry site?" or "Draft a blog post about our opening hours". Claude replies with a private preview link; nothing goes live until it's published.

Have a WordPress site? Ask Claude to "import my WordPress site". It opens the admin's Import page, which copies in your posts, pages, categories, tags and images, from the site's address or its export file. Old addresses redirect to the new ones. From a terminal, run `npx contentflurry import https://example.com` in your site's folder. You can [take your site back to WordPress](https://contentflurry.com/guides/export-to-wordpress) later.

## Develop

```bash
pnpm i
pnpm dev    # serves an example site at http://localhost:4321
pnpm test
```

You need Node.js 24.11 or newer and pnpm. [Contribute](https://contentflurry.com/guides/contribute) says where things are and where to start.

## How it works inside

[Inside ContentFlurry](docs/README.md) shows how the code fits together and leads to a page for each part. [Decisions](docs/decisions.md) says what was chosen and why.

## No warranty

ContentFlurry is under the [MIT license](LICENSE) and comes “as is”, without warranty of any kind. [What that means](https://contentflurry.com/disclaimer). It isn't affiliated with or endorsed by WordPress, Anthropic or the other companies named here.

## For AI agents

Building a site for someone? Read [this page](https://contentflurry.com/docs/for-ai-agents.md) first. Every page of the docs is also plain Markdown, listed in [llms.txt](https://contentflurry.com/llms.txt).

Changing ContentFlurry itself? Start with [AGENTS.md](AGENTS.md).

## Security

Found a problem? [Report it privately](SECURITY.md), so it can be fixed before others know.

## License

ContentFlurry is licensed under [MIT](LICENSE): use it, change it, host it and sell what you build with it. Your own plugins and themes can use any license.

The Editorial theme's font, Source Serif 4, has its own [Open Font License](themes/editorial/fonts/OFL.txt).
