---
title: Show your posts on another website
section: Examples
order: 76
summary: Use ContentFlurry for writing, and any framework for the website.
---
**You'll use:** the web API, with a key that can only read.

[Make a key](/docs/web-api#make-a-key) with the Reviewer role. Then get your posts on your server, in any framework:

```js latest-posts.mjs
const site = "https://example.com";

export async function latestPosts() {
  const answer = await fetch(`${site}/api/v1/content/posts?limit=5&with=categories`, {
    headers: { Authorization: `Bearer ${process.env.SITE_KEY}` },
  });
  if (!answer.ok) throw new Error((await answer.json()).detail);

  const { items } = await answer.json();
  return items.map((post) => ({
    title: post.fields.title,
    url: site + post.url,
    topics: post.linked.categories.map((category) => category.fields.name),
  }));
}
```

In an [Astro](https://astro.build) page, for example:

```html
---
import { latestPosts } from "../latest-posts.mjs";
const posts = await latestPosts();
---
<ul>
  {posts.map((post) => <li><a href={post.url}>{post.title}</a></li>)}
</ul>
```

- **Keep the key on the server.** Anyone can read what's in a web page.
- **`body` is Markdown**, so your framework can turn it into HTML.

**Make it yours:** rebuild that website whenever you publish, with a [webhook](/docs/webhooks) to your host's build address.
