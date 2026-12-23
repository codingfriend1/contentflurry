# Rendering

Turns an address into a page, by running the theme in a sandbox.

```ts
const renderer = new Renderer({ broker, theme: loadTheme(dir) });

const page = await renderer.render("/blog/hours");
page.status; // 200
page.html;
page.tags;   // everything it read
```

What else it knows about a site's pages is grouped by subject:

| | |
| --- | --- |
| [`theme`](src/live-theme.ts) | The live theme: its styles, fonts, settings and what it offers the owner |
| [`pages`](src/site-pages.ts) | What's at an address, where an item is, and the lists of a kind of content |
| [`site`](src/site-about.ts) | Its title, logo and icon |
| [`feeds`](src/feeds.ts) | The sitemap, feeds and `llms.txt` |
| [`emails`](src/emails.ts) | Emails about new pages |
| [`kept`](src/kept-pages.ts) | Pages in memory, and when they go |

Drawing one page goes through these files:

1. [`renderer.ts`](src/renderer.ts) says which page, for whom, and adds our scripts at the end.
2. [`drawing.ts`](src/drawing.ts) finds what's at the address and runs the theme with it.
3. [`page-reads.ts`](src/page-reads.ts) answers what the theme asks for, and notes a tag for each.
4. [`places.ts`](src/places.ts) puts in what plugins show.
5. [`page-meta.ts`](src/page-meta.ts) writes what search engines and sharing use.

## The sandbox

Themes and plugins are code we didn't write, so neither runs in the site's own JavaScript. The [sandbox library](../../libraries/sandbox/README.md) runs them in QuickJS, a small JavaScript engine compiled to WebAssembly. [`sandbox.ts`](src/sandbox.ts) tells it which packages each may import, gives every thread Preact once, and adds hints to common mistakes.

```ts
await runInSandbox({
  entry: 'globalThis.__cf_result = "Hello"',
  modules: {},                        // all it can import, besides a short list
  host: (name, args) => …,            // all it can call
  input: null,
  limits: { timeoutMs: 2000, memoryBytes: 64 * 1024 * 1024 },
});
```

There are no files, network, environment or processes inside, because nothing hands them in. Each run gets a new runtime, so nothing is left from the one before. `timeoutMs` is how long the code itself may work. What other programs do on a busy server doesn't count, nor does the site's time answering `host` calls, up to 5 seconds on the clock for a run (D-205). A new thread's start and waiting for `later` calls never count.

It happens in a thread of its own:

1. The site gives the thread a job, and answers other visitors until it says something.
2. A `host` call comes back over the line between them. The site answers, and the code goes on.
3. At the limit, QuickJS stops the code. If it can't, because it's in the middle of something built in, the site ends the thread half a second after the most it may take on the clock and starts another for the next run.

One thread is always ready. A second stays for a minute after it was needed, and one whose run used more than 32 MB is ended, since the engine never gives memory back (D-243). A run that waits for another service keeps its thread, so 16 of those go at once and the rest wait their turn. Drawing pages never waits for them.

A theme's `content.posts.find(…)` is one of those `host` calls, and each one costs time, so a page asks once for the same item or picture and hands out copies after that. Components can wait for an answer: one that does draws nothing at first, and the page is drawn again with what it gave (D-218). Two pages are drawn at a time, and the rest wait their turn (D-170). A query goes to the [broker](../core/src/data/README.md) as a principal that can only read what's live, with no visitor in it. A shared page can't contain what one person may see, because the theme is never told who is looking, only whether it's a member.

## A theme made of two

With `"extends": "starter"` in its `theme.json`, a site's theme folder only has what differs from Starter. [`extendTheme`](src/extend-theme.ts) joins the two into one whole theme, which is all the rest of the code ever sees.

## The cache

Pages are kept in memory until something they read changes.

1. While a page is drawn, every read adds a tag: `doc:<id>` for an item, `type:posts` for a list, `media:<id>` for an image. Every page has `routes`, which changes when addresses move for a whole type or with a redirect. A page that wasn't found at its own address also has `paths`, which changes when any address comes or goes (D-194).
2. A change in the broker emits tags.
3. `kept.purge` drops every page with one of them.

Pages that are kept and pages drawn fresh have to be identical, and a test makes many random changes to check it. Three details keep that true:

- Visitors asking for the same page at once share one drawing of it.
- A page that was being drawn during a change is shown but not kept.
- When another process changed the database, such as an import in a terminal, everything is dropped.

An address can also say which view of a page to show and how long its lists are, as in `/?view=oldest&more=latest-2`. [`pageAddress`](src/address.ts) reads that and drops the rest. Those pages and missing ones can be made up without end, so only the last 200 are kept.

Members share a second copy of each page. Search, previews and team-only pages are never kept.

## Parts of a page

| | |
| --- | --- |
| [Places for plugins](src/places.ts) | A theme's `<Slot>` and `::plugin name` in a text are filled after the theme is done |
| [Fresh parts](src/fresh.ts) | Drawn again every 1 second to 1 day while the page around them stays |
| [Interactive parts](src/interactive.ts) | Run in the visitor's browser, in a frame that can't reach the site |
| [Notes](src/notes.ts) | Marks the words in a text that open a note a plugin wrote |
| [Image focus](src/image-focus.ts) | Keeps the part of an image that matters in view |
| [Head, feeds and sitemap](src/seo.ts) | Titles, descriptions, sharing pictures, RSS and `llms.txt` |

## Other ways to draw a page

| | |
| --- | --- |
| `renderPreview(id)` | With a draft in place of what's live |
| `renderWithTheme(theme, path)` | In another theme, before it's used |
| `renderWithDesign(path, settings)` | With settings that aren't saved yet |
| `renderSearch(words)` | Search results |
| `renderForTeam(doc)` | A page only the team can open |

When a theme fails, the visitor gets a plain page with a reference, and the error goes to the log under it.
