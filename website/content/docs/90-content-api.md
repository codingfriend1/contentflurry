---
title: Content reference
section: Reference
order: 90
summary: Everything you can do with content, in themes and plugins. New to it? Start with “Read and write content”.
---
```ts
const post = await content.posts.get({ query: { slug: "soup" } });
const posts = await content.posts.find({ sort: { publishedAt: -1 }, limit: 10 });
```

[Read and write content](/docs/reading-and-writing) explains it with examples.

## One item

`which` is an id, or `{ query }` for the first that matches.

| Call | What you get |
|---|---|
| `content.posts.get(which, options)` | The item, or null |
| `content.posts.create(data, { locale })` | A new draft |
| `content.posts.update(which, data, { version })` | The item, with only those fields changed. `version` is the one you read, and is needed in a kind that keeps versions |
| `content.posts.upsert({ query }, data, { locale })` | The item with those fields changed, or [a new draft](/docs/reading-and-writing#change-it-or-make-it) when there's none |
| `content.posts.publish(which, { version })` | The item, now live. With `version`, only if that's what would go live |
| `content.posts.remove(which)` | The item, now in the trash for 30 days |
| `content.posts.versions(which)` | Every saved version, newest first: `id`, `createdAt`, `published`, `current` |
| `content.posts.version(which, version)` | What that version's fields said, such as to compare two |
| `content.posts.revert(which, version)` | The item, with that version as its draft |
| `content.posts.order()` | The ids [in the order the owner put them](/docs/lists#the-owner-s-own-order) |
| `content.posts.reorder(ids)` | Nothing: that order is live at once |
| `content.posts.related(id, "categories", options)` | What a field links to, or what links to it |

## Everything that matches

| Call | What you get |
|---|---|
| `content.posts.find(options)` | A list, once you `await` it |
| `content.posts.find(options).count()` | How many |
| `content.posts.find(options).insights()` | What's counted about each |
| `content.posts.find(options).update(data)` | How many were changed |
| `content.posts.find(options).publish()` | How many were published |
| `content.posts.find(options).remove()` | How many went to the trash |

A field or option that doesn't exist is an error, so a slip such as `{ titel: "Soup" }` never finds everything. The error says which name is nearest.

## Options

| Option | What it does |
|---|---|
| `query` | Which ones, by [indexed fields](/docs/fields#options-they-share), `id`, `status` or a linked item's field |
| `sort` | `{ publishedAt: -1 }`. 1 is A to Z and oldest first |
| `limit` | 50 unless you say, and at most 500 |
| `skip` | How many to pass over |
| `fields` | `{ title: true }` is only that, `{ body: false }` is all but that |
| `with` | Linked items in place of their ids, and `comments` or `insights` |
| `drafts` | `true` brings changes that aren't live yet |
| `locale` | Only this language |

## Compare

| In a query | Means |
|---|---|
| `{ minutes: 20 }` | Is 20 |
| `{ minutes: { $ne: 20 } }` | Isn't |
| `{ minutes: { $gt: 20 } }`, `$gte` | More than, or the same too |
| `{ minutes: { $lt: 20 } }`, `$lte` | Less than, or the same too |
| `{ slug: { $in: ["a", "b"] } }` | One of these |
| `{ cover: { $exists: true } }` | Is filled in |
| `{ categories: { slug: "dinner" } }` | What it links to has this |

## Sort by

| In a sort | What comes first |
|---|---|
| `{ publishedAt: -1 }` | The newest |
| `{ "insights.reads": -1 }` | The most read. `views`, `likes` and events such as `insights.hearts` work too |
| `{ order: 1 }` | The owner's own order for all of a type, a category's posts too |

## On an item

Its fields are right on it. These are on every one:

| | |
|---|---|
| `item.id`, `item.type` | Its id, and its content type, such as `posts` |
| `item.slug`, `item.url` | The last part of its address, and the whole path. Null in a type without pages |
| `item.status` | `published`, `draft` and so on |
| `item.editedAt` | When it last said something else |
| `item.version` | Which saved version it is, in a kind that keeps versions |
| `item.related("categories", options)` | What's linked to it |
| `item.related("comments", options)` | Its comments, newest first |
| `item.related("authors")` | Who it's by: `[{ name: "Ada" }]` |
| `item.summary`, `item.words`, `item.embeds` | Worked out from its text, when `fields` asks for them |

A comment has `doc`, `replyTo`, `name`, `text`, `role` and `publishedAt`.

## Fields

| Field | Extra options |
|---|---|
| `f.text()` | `multiline`, `maxLength` |
| `f.email()` | |
| `f.richText()` | |
| `f.slug()` | `from` |
| `f.number()`, `f.int()` | `min`, `max`, `step` |
| `f.money()` | `currency`, `min`, `max` |
| `f.boolean()` | |
| `f.datetime()` | |
| `f.choice(choices)` | `many` |
| `f.url()` | |
| `f.media()` | `accept`, `many` |
| `f.reference(type)` | `many` |
| `f.json()` | For your code only. People can't edit it |

All take `label`, `help`, `required`, `default`, `unique`, `indexed`, `sensitive`, `eraseOnRequest`, `requiredPreservationDays` and `autoEraseAfterDays`, where they make sense. See [Fields](/docs/fields).
