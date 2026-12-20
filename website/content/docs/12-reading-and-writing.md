---
title: Read and write content
section: Content
order: 12
summary: Find, create, change and publish with a few verbs that work the same in themes, plugins and the web API.
---
`content` has every kind of content by its name. One rule covers all of it:

> **A verb on a kind acts on one item. The same verb after `find` acts on everything that matches.**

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
| `with` | Puts linked items in place of their ids, so `post.categories[0].name` works |

Both `query` and `sort` take [indexed fields](/docs/fields#options-they-share). To follow a link in a query, say what the other item has: `{ categories: { slug: "dinner" } }`.

## Use an item

Its fields are right on it, next to `id`, `type`, `slug`, `url`, `status` and `editedAt`:

```tsx
<a href={post.url}>{post.title}</a>
```

And it can tell you what belongs to it:

```ts
await post.related("categories"); // what a field links to
await category.related("posts", { limit: 5 }); // and the other way around
await post.authors(); // [{ name: "Ada" }]
await post.comments(); // newest first
```

## Count

```ts
const drafts = await content.posts.find({ query: { status: "draft" } }).count();
```

## Change things

A plugin can write, once the owner allows it. Themes only read.

```ts
const post = await content.posts.create({ title: "Soup" }); // a draft, at /blog/soup
await content.posts.update(post.id, { excerpt: "Warm" }); // only this field
await content.posts.publish(post.id);
await content.posts.remove(post.id); // to the trash, for 30 days
```

- **What's live stays as it is** until you `publish`.
- **After `find`**, a change is for every match, or for none if one can't be changed. It stops at 1,000 items.
- **Drafts stay out** unless you ask: `drafts: true`, or `query: { status: "draft" }`.

## Permissions

Your plugin's own types need none. For the site's content, ask for what you use:

| Permission | Lets you |
|---|---|
| `content:read:posts` | Read what's live |
| `content:readDrafts:posts` | Read drafts too. `update` needs it as well, since it starts from the draft |
| `content:write:posts` | Create and change drafts |
| `content:publish:posts` | Publish and unpublish |
| `content:delete:posts` | Move to the trash |

`content:read:*` is every kind, except comments and what other plugins collected.

## Comments

They work the same way, with `doc` (the page), `name`, `text`, `replyTo`, `role` and `publishedAt`:

```ts
const latest = await content.comments.find({
  limit: 5,
  with: { doc: { fields: { title: true } } },
});
```

A plugin needs `content:read:comments`. Only people can approve, answer or remove one.

## Sort by what's popular

```ts
await content.posts.find({ sort: { "insights.reads": -1 }, limit: 5 });
await content.posts.find({ sort: { "insights.likes": -1 }, limit: 5 });
```

The order is worked out every ten minutes. Until the owner [counts readers](/guides/readers), you get the newest. A plugin needs `readers:read` for it.

## Let your editor help

`npx contentflurry dev` writes `contentflurry-types.d.ts`, so VS Code and others suggest your own fields and mark a typing mistake. To write it without starting the site:

```bash
npx contentflurry types
```
