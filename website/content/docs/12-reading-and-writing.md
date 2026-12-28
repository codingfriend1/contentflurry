---
title: Read and write content
section: API
order: 12
summary: Find, create, change and publish with a few verbs that work the same in themes, plugins and the web API.
---
`content` has every content type by its name. One rule covers all of it:

> **A verb on a type acts on one item. The same verb after `find` acts on everything that matches.**

```ts
const soup = await content.posts.get({ query: { slug: "soup" } });
const newest = await content.posts.find({ sort: { publishedAt: -1 }, limit: 10 });

await content.posts.publish(soup.id);                             // one
await content.posts.find({ query: { status: "draft" } }).publish(); // all of them
```

## Find

```ts
const posts = await content.posts.find({
  query: { categories: { slug: "dinner" }, publishedAt: { $gt: "2026-12-01" } },
  sort: { publishedAt: -1 },
  limit: 10,
  skip: 20,
  fields: { title: true, cover: true },
  with: { categories: true },
});
```

| Option | What it does |
|---|---|
| `query` | Which ones. A value, or a comparison: `$gt` `$gte` `$lt` `$lte` `$ne` `$in` `$exists` |
| `sort` | `1` is A to Z and oldest first, `-1` is the other way around |
| `limit`, `skip` | How many, and how many to pass over. 50 unless you say, and at most 500 |
| `fields` | Only these, which is much quicker for a long list. `{ body: false }` is all but that one |
| `with` | Puts linked items in place of their ids, so `post.categories[0].name` works. It brings what links back too: `categories.find({ with: { posts: { limit: 3 } } })` gives each category its newest posts |

Both `query` and `sort` take [indexed fields](/docs/fields#options-they-share). To follow a link in a query, say what the other item has: `{ categories: { slug: "dinner" } }`.

## Use an item

Its fields are right on it, next to `id`, `type`, `slug`, `url`, `status`, `editedAt` and, in a kind that keeps versions, `version`:

```tsx
<a href={post.url}>{post.title}</a>
```

And it can tell you what belongs to it:

```ts
await post.related("categories"); // what a field links to
await category.related("posts", { limit: 5 }); // and the other way around
await post.related("authors"); // who it's by: [{ name: "Ada" }]
await post.related("comments"); // newest first
```

## Count

```ts
const drafts = await content.posts.find({ query: { status: "draft" } }).count();
```

## Change things

A plugin can write, once the owner allows it. Themes only read.

```ts
const post = await content.posts.create({ title: "Soup" }); // a draft, at /blog/soup
await content.posts.update(post.id, { excerpt: "Warm" }, { version: post.version }); // only this field
await content.posts.publish(post.id);
await content.posts.remove(post.id); // to the trash, for 30 days
```

- **What's live stays as it is** until you `publish`.
- **Say which version you read** when you change one: `{ version: post.version }`. When someone saved after it, the change is refused, so nothing they wrote is lost: read it again and decide. A kind that's never published keeps no versions, and needs none.
- **After `find`**, a change is for every match, or for none if one can't be changed. It stops at 1,000 items.
- **Drafts stay out** unless you ask: `drafts: true`, or `query: { status: "draft" }`.

## Go back to an earlier version

Every change is saved as a version. `revert` makes an earlier one the draft again, and you publish it to put it back on the site:

```ts
const [, before] = await content.posts.versions(post.id); // newest first
await content.posts.revert(post.id, before.id);
await content.posts.publish(post.id);
```

## Change it, or make it

When the same thing can arrive twice, such as a row of a spreadsheet, let one call look first. `upsert` changes the one it finds, and makes it when there's none:

```ts
await content.recipes.upsert({ query: { slug: "soup" } }, { title: "Soup", minutes: 20 });
```

- **A new one gets what's in the `query` too**, so the recipe above has the slug `soup`. That's why a query here takes only plain values in [indexed fields](/docs/fields#options-they-share).
- **Two requests at the same moment** still make only one.
- **It looks among drafts too**, and what it makes or changes is a draft until you `publish`. What's in the trash counts as not there.

## Permissions

Write the code, and ContentFlurry works out what your plugin needs from it. The owner approves that. Ask for less by fetching less:

```ts
content.posts.find({
  query: { categories: { slug: "grace" } },
  fields: { title: true, excerpt: true },
});
// “Read the title, excerpt, and categories of your posts (published), only where categories has “grace””
```

Your plugin's own types need no permission. See [permissions](/docs/permissions-and-limits).

## Comments

They work the same way, with `doc` (the page), `name`, `text`, `replyTo`, `role` and `publishedAt`:

```ts
const latest = await content.comments.find({
  limit: 5,
  with: { doc: { fields: { title: true } } },
});
```

Only people can approve, answer or remove one.

## Sort by what's popular

```ts
await content.posts.find({ sort: { "insights.reads": -1 }, limit: 5 });
await content.posts.find({ sort: { "insights.likes": -1 }, limit: 5 });
```

The order is worked out every ten minutes. Until the owner [counts readers](/guides/readers), you get the newest.

## Let your editor help

`npx contentflurry dev` writes `contentflurry-types.d.ts`, so VS Code and others suggest your own fields and mark a typing mistake. To write it without starting the site:

```bash
npx contentflurry types
```
