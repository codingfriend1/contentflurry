---
title: Use the web API
section: Connect
order: 50
summary: Read and write your content from any app, script or language, with a key that has its own limits.
---
Every site has a JSON API, with no setup. All you need is a key.

## Make a key

1. In the admin, go to **Staff → Outside tools** and choose **Make a key**.
2. Say what it's for, choose its roles, and choose when it ends.
3. Copy it. You see it only once.

## Read

```bash
curl -H "Authorization: Bearer YOUR_KEY" \
  "https://example.com/api/v1/content/posts?limit=2"
```

```json
{
  "items": [
    {
      "id": "019b1f0e-…",
      "type": "posts",
      "url": "/blog/soup",
      "status": "published",
      "version": "019b1f0f-…",
      "fields": { "title": "Soup", "slug": "soup", "body": "Warm and **quick**." }
    }
  ],
  "next": "019b1f0c-…"
}
```

The same in JavaScript:

```js
const site = "https://example.com/api/v1";
const headers = { Authorization: `Bearer ${process.env.SITE_KEY}` };

const answer = await fetch(`${site}/content/posts?limit=2`, { headers });
const { items } = await answer.json();

for (const post of items) console.log(post.fields.title);
```

Use `pages`, `events` or any other kind in place of `posts`.

| Add | To get |
|---|---|
| `?limit=20` | How many, up to 100. 50 unless you say |
| `?after=ID` | The next ones. Use `next` from the last answer, until it's `null` |
| `?query[slug]=soup` | Only those with that value, in an [indexed field](/docs/fields#options-they-share) |
| `?query[categories.slug]=dinner` | Those linked to it |
| `?with=categories` | The linked items too, in `linked` |
| `?drafts=true` | The latest drafts, if the key may see them |

## Write

A new item is a draft. Formatted text is Markdown:

```bash
curl https://example.com/api/v1/content/posts \
  -H "Authorization: Bearer YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"fields": {"title": "Hello", "slug": "hello", "body": "Some **bold** text"}}'
```

To change or publish one, say which version you saw last. If someone changed it since, you get a 412 and nothing is overwritten:

```bash
curl -X PATCH https://example.com/api/v1/content/posts/ID \
  -H "Authorization: Bearer YOUR_KEY" \
  -H "Content-Type: application/json" \
  -H 'If-Match: "VERSION"' \
  -d '{"fields": {"excerpt": "A short summary"}}'
```

`VERSION` is the `version` in the last answer. Publishing is the same, with `POST …/ID/publish`.

## Add a picture

```bash
curl "https://example.com/api/v1/media?filename=garden.jpg&alt=Rows%20of%20garlic" \
  -H "Authorization: Bearer YOUR_KEY" \
  -H "Content-Type: image/jpeg" \
  --data-binary @garden.jpg
```

Put the `id` you get in an image field, such as `cover`. JPEG, PNG, GIF, WebP and AVIF work, up to 25 MB.

## Try it in the admin

Open **Staff → API** in your admin. Every request is there, with your own fields and a **Run** button. It runs as you, so you don't need a key. People without the Staff menu find **API** under their name.

It's your real site: reading changes nothing, and the button says when a request does.

## Let a tool do the work

Your site describes its own API in [OpenAPI](https://www.openapis.org/) 3.1, with your own kinds of content and their fields:

```bash
curl -H "Authorization: Bearer YOUR_KEY" \
  https://example.com/api/v1/openapi.json -o contentflurry.json
```

Open that file in an API tester such as [Bruno](https://www.usebruno.com) or [Postman](https://www.postman.com), or make typed code from it:

```bash
npx openapi-typescript contentflurry.json -o contentflurry.d.ts
```

Signed in to the admin, you can open that address in your browser too.

Just looking? `https://contentflurry.com/openapi.json` describes a small example site, and needs no key. The [web API reference](/docs/web-api-reference) shows the same here.

## What a key can do

- **Only what its roles allow**, and never more than the person who made it.
- **It writes drafts.** It publishes only if you tick **Let it publish without asking**.
- **It never deletes**, or reaches people, plugins, design, settings or backups.
- **It gets no [sensitive fields](/docs/fields#keep-a-field-secret)**, unless a role names one.
- **It ends** after a year at most. **End key** stops it at once.

Keys work only over https, or on your own computer. Never put one in the code of a web page, where anyone can read it.

## When something goes wrong

Errors are JSON, with what happened in `detail` and what to do in `fix`:

| Status | What it means |
|---|---|
| 400 | The request has a mistake. A misspelled parameter is refused too, so you never get the wrong items |
| 401 | The key is missing, unknown or has ended |
| 403 | The key can't do this |
| 412 | Someone changed the item first. Read it again |
| 428 | `If-Match` is missing |
| 429 | More than 300 requests in a minute. Wait for `Retry-After` |

Every `code` is explained in [Error codes](/guides/error-codes).

An [AI agent](/guides/ai-agents) uses the same key at an address of its own.
