---
title: Lists
section: Themes
order: 22
summary: Show many items, quickly, with a "Show more" button and more than one order.
---
```tsx
const posts = await content.posts.find({
  sort: { publishedAt: -1 },
  limit: 12,
  fields: { title: true, cover: true, summary: true, words: true },
  with: { categories: true },
});
```

Two habits keep a long list fast:

- **Name the `fields` you show.** It's about ten times quicker without the whole text of each post.
- **Bring links along** with `with`, so no card has to ask for its own.

Three extra fields come from the text without loading it: `summary` (its start), `words` (for `readingTime(post.words)`) and `embeds` (the addresses of its videos).

## Show more

Starts with a few, and adds more when asked:

```tsx
<ShowMore
  name="latest"
  step={9}
  class="cards"
  items={(limit) => content.posts.find({ sort: { publishedAt: -1 }, limit })}
>
  {(post, id) => (
    <article id={id}>
      <a href={post.url}>{post.title}</a>
    </article>
  )}
</ShowMore>
```

It works without JavaScript too.

- Give each list on a page its own `name`.
- Draw one element for each item, and put `id` on it.
- `as="ul"` makes it a real list, and `label` changes the words on the button.

## Pictures

Ask for each post's cover as a picture with `with`, in one go for the whole list:

```tsx
const posts = await content.posts.find({ limit: 10, with: { cover: { size: "medium" } } });
const cover = post.cover;

{cover && (
  <img src={cover.url} srcset={cover.srcset} sizes="(max-width: 40rem) 100vw, 20rem" alt={cover.alt} />
)}
```

`srcset` lists smaller copies, and `sizes` says how wide you show it, so a phone loads a small one. Crop with `object-fit: cover`, and the part the owner chose stays in view.

## More than one order

`view` is what an address says after `?view=`. You choose the names:

```tsx
const read = view === "most-read";
const posts = await content.posts.find({
  sort: read ? { "insights.reads": -1 } : { publishedAt: -1 },
  limit: 20,
});
```

```tsx
<nav aria-label="Order">
  <a href={path} aria-current={read ? undefined : "true"}>Newest</a>
  <a href={`${path}?view=most-read`} aria-current={read ? "true" : undefined}>Most read</a>
</nav>
```

A site exported as files has only the first view, so leave the links out when `static` is true.

## Show the numbers

```tsx
const posts = await content.posts.find({ limit: 5, with: { insights: true } });
const hearts = posts[0]?.insights["reactions:hearts"] ?? 0;
```

Each has `views`, `visits`, `reads` and `likes`. What a plugin counts has its name in front, and is 0 while that plugin is off. For the page you're on, use `await insights.get(doc.id)`.

## The owner's own order

The owner can put [all posts](/guides/find-and-order#put-all-your-posts-in-order) or [all of any other type](/guides/find-and-order#put-pages-or-anything-else-in-order) in order by hand. A category's posts follow the same order. Follow it like this:

```ts
await content.posts.find({ sort: { order: 1 } });
await content.pages.find({ sort: { order: 1 } });
await content.posts.find({ query: { categories: doc.id }, sort: { order: 1 } });
```

What the owner hasn't placed yet comes first and newest first among posts, and last and oldest first in everything else. A type with a field of its own called `order` is sorted by that field instead.

A plugin can put all of a type in order too, and read the order back as ids. It needs to be allowed to change the `order` field of any of them:

```ts
await content.posts.reorder([first.id, second.id]);
const ids = await content.posts.order(); // [] when they go by date
```

What isn't in the list comes after, as if it had no place, and `reorder([])` goes by date again. It's live at once, and isn't a new version.
