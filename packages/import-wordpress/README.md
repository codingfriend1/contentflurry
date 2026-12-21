# WordPress import and export

Copies a WordPress site in, from its address or from the files it exported, and [takes a site back there](#the-way-back).

```ts
await importWordPress(broker, me, "https://example.com", { publish: true });
await importWordPress(broker, me, [{ name: "site.xml", bytes }]);
```

Running it again only adds what's new, and one way can follow the other: the [broker](../core/src/data/README.md) remembers which old item became which new one.

## Two ways to read, one way to store

| | What it sees |
| --- | --- |
| [`online.ts`](src/online.ts) | What anyone can read through WordPress's public API |
| [`export-file.ts`](src/export-file.ts) | Everything in a file from **Tools → Export**, so also drafts, private and scheduled posts, and waiting comments |

Both give a `WordPressSite`, described in [`wordpress.ts`](src/wordpress.ts). Everything after that is shared, in [`import.ts`](src/import.ts):

1. Match old addresses with new ones, so links in the text point at the new site.
2. Copy the images, and say what each shows if the old site did.
3. Turn the text into [structured content](src/html.ts), with the [shortcodes and paragraphs](src/classic.ts) of the classic editor, or from Markdown if a plugin kept a post that way. HTML with no structure of its own, like an audio player, becomes a block that's cleaned each time it's drawn.
4. Save posts and pages as drafts and, with `publish`, put live what was public.
5. Bring the comments, the [menu](src/menu.ts) and the site's name.
6. Redirect every old address.

The report counts what came across and says in plain words what didn't, in `notes`. In `steps` is what's left for a person to do, such as turning comments on.

A file doesn't say which time zone the site used, but it has each time twice: on the site's clock and in UTC. [`zone.ts`](src/zone.ts) finds a place that fits.

## Who wrote it

Between reading and storing, you can ask who each old author is:

```ts
const old = await readWordPress(broker, me, "https://example.com");
writersOf(old); // [{ id: 7, name: "Ann", items: […] }]
await importWordPress(broker, me, old, { authors: new Map([[7, annsAccount]]) });
```

Anyone left out of `authors` becomes whoever runs the import. `broker.staff.create` makes an account for someone new.

## Content types

Besides `posts` and `pages`, `old.kinds` has each content type a plugin or theme added. `types` says where each goes, by its name there:

```ts
await importWordPress(broker, me, old, {
  types: new Map([
    ["books", { add: "Book" }], // a new one, from what one of them is called
    ["news", { into: "posts" }], // one there is
  ]),
});
```

`wanted` is false for one that visitors couldn't open there, such as a form.

## Custom fields

Only a file has them, for posts, pages, other types, categories and tags. WordPress keeps each as a name and some text, so [`fields.ts`](src/fields.ts) works out what kind of field it would be: from Advanced Custom Fields' own description when the file has it, or else from the values.

```ts
const old = await readWordPress(broker, me, files);
const { fields } = fieldsOf(old); // [{ key: "in_short", field: f.text({ label: "In short" }), items, example, wanted }]
await importWordPress(broker, me, old, {
  fields: new Map([
    ["in_short", { into: "excerpt" }], // a field there is, where it's empty
    ["pages", { add: f.number({ label: "Pages" }) }], // a new one
    ["genre", { link: { add: "Genre" } }], // a content type of its own, which posts link to
    ["mood", { link: { into: "feeling" }, about: "summary" }], // one there is, and the field for descriptions
  ]),
});
```

What the admin suggests for each type and field is `suggestedTypes` and `suggestedFields` in `@contentflurry/admin`. The command line imports with those (D-196).

WordPress calls a way of sorting a taxonomy. One that a theme or plugin added is in `old.groups` with everything in it, also what nothing uses, and is listed as a field. `optionsOf(old, field)` gives what a field can become items from, or null. Their old addresses aren't in the file, so the import asks the old site.

Anything left out stays behind, and so does a value that doesn't fit. The report says which. Lists are stored as PHP wrote them, and [`php.ts`](src/php.ts) reads those without running anything.

## What stays behind

Usernames and email addresses of accounts, and the IP addresses, websites and pictures of people who commented. Their email address is kept with their comment, unless `addresses` is `false`. A post that had a password arrives as a draft.

## The way back

```ts
const { xml, plugin, steps, notes } = toWordPress(broker, me, "https://example.com");
```

[`to-wordpress.ts`](src/to-wordpress.ts) writes the file that WordPress's own importer reads, and [`blocks.ts`](src/blocks.ts) writes each text as WordPress's editor would. Our own import reads the same file, so a test takes a post there and back.

- `address` is where the site is online. WordPress fetches the images from there.
- `plugin` is PHP that adds the site's own content types, or null. WordPress skips a type it doesn't know. [`zip.ts`](src/zip.ts) packs it.
- `steps` are settings the file can't carry, and `notes` says what stays behind.

It only has what `me` can read, with the email addresses of people who commented, and never the name of an account (D-242). Subscribers go to an email plugin, in a file of their own that the admin makes.

## Fetching

[`fetch.ts`](src/fetch.ts) only asks public addresses, and checks again after each redirect, so an import can't be used to reach the network the server is on. Tests pass a `fetcher` of their own.
