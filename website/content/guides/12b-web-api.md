---
title: The web API
section: Build
order: 24
summary: Let another app or script read content and write drafts, with a key that has its own limits.
---
Other apps and scripts can work with your content over the web: a form that files new posts, a script that reads your latest articles, or an automation service. Each one gets its own key.

## Make a key

In the admin, go to **Staff → Outside tools** and choose **Make a key**. Say which tool it's for, choose roles, and choose when it ends. The page shows what the key will be able to do before you make it. Making one asks for your passkey, because it gives access.

You see the key once. Paste it into the tool straight away. ContentFlurry keeps only a fingerprint of it, so if you lose it, end it and make another.

A key's limits:

- **It stays inside the roles you chose.** To open only some items or fields, such as the tags of posts, [make a role](/guides/people-and-sign-in) for it.
- **It gets no sensitive fields**, unless one of its roles names that field. “Every field” leaves them out.
- **It writes drafts.** It can publish only if you tick **Let it publish without asking**, and only what its roles allow.
- **It can never delete anything** or reach people, plugins, design, settings or backups.
- **It can never do more than the person who made it.** If their access shrinks, so does the key's. If they're paused or removed, it stops.
- **It ends**, after a year at most.

To stop a key, choose **End key**. It stops working on its next request. What it made stays.

An AI agent can use the same key at [an address of its own](/guides/ai-agents).

## Use it

Send the key in the `Authorization` header of each request:

```bash
curl -H "Authorization: Bearer YOUR_KEY" https://example.com/api/v1/me
```

That answers with the key's name and what it can do with each kind of content. Keys work only over https, or on your own computer. Don't put one in an address, in the code of a web page, or anywhere public.

| Request | What it does |
|---|---|
| `GET /api/v1/me` | What this key can do |
| `GET /api/v1/types` | Each kind of content and its fields |
| `GET /api/v1/openapi.json` | This whole API described for tools, see [below](#let-a-tool-read-the-api) |
| `GET /api/v1/content/posts` | A list of posts, newest first |
| `GET /api/v1/content/posts/ID` | One post |
| `POST /api/v1/content/posts` | Make a draft |
| `PATCH /api/v1/content/posts/ID` | Change some fields of a draft |
| `POST /api/v1/content/posts/ID/publish` | Publish the draft |
| `GET /api/v1/search?q=garlic` | Live pages with those words, best first |
| `GET /api/v1/media` | A list of images, newest first |
| `GET /api/v1/media/ID` | One image, with its address and description |
| `GET /api/v1/media/ID/file` | The image file itself |
| `POST /api/v1/media?filename=photo.jpg` | Add an image |
| `PATCH /api/v1/media/ID` | Change its description (`alt`), `caption` or `focus`, the part that stays in view where it's cropped, such as `{"x": 70, "y": 20}` in percent |

Use `pages`, or any other kind from `/api/v1/types`, in place of `posts`.

### Read

You get what's live. Each item has its `fields`, and `author` says who it's by as visitors see them. Add `?drafts=true` for the latest drafts, if the key's roles can see them.

A list holds up to 50 items, or as many as you ask for with `limit`, up to 100. When there are more, `next` holds an id. Send it back as `?after=ID` for the next ones, until `next` is `null`. Nothing is skipped or repeated if content changes in between.

Narrow a list with `?query[slug]=hello`. It works on the fields that `/api/v1/types` marks with `query`. A field that points to other content takes an id, such as `?query[categories]=<id>` for the posts in a category. You can also name a field of that content: `?query[categories.slug]=dinner`.

Add `?with=categories,tags` to get what those fields link to in the same answer. It's in `linked`, always as a list, and leaves out what isn't live:

```json
{ "id": "…", "fields": { "title": "Soup", "categories": ["…"] }, "linked": { "categories": [{ "id": "…", "fields": { "name": "Dinner" } }] } }
```

A parameter that a request doesn't take is refused with a 400, so a typing mistake never gets you the wrong items.

### Write

Send the fields as JSON. Formatted text, such as a post's body, is Markdown both ways.

```bash
curl https://example.com/api/v1/content/posts \
  -H "Authorization: Bearer YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"fields": {"title": "Hello", "slug": "hello", "body": "Some **bold** text"}}'
```

To change or publish something, say which version you last saw, in quotes, in an `If-Match` header. It's the `version` in the last answer, and also its `ETag`. If someone has changed it since, you get a 412 and nothing is overwritten: read it again, then repeat your change.

```bash
curl -X PATCH https://example.com/api/v1/content/posts/ID \
  -H "Authorization: Bearer YOUR_KEY" \
  -H "Content-Type: application/json" \
  -H 'If-Match: "VERSION"' \
  -d '{"fields": {"excerpt": "A short summary"}}'
```

### Images

Send the file as it is, and say what it's called:

```bash
curl "https://example.com/api/v1/media?filename=garden.jpg&alt=Rows%20of%20garlic" \
  -H "Authorization: Bearer YOUR_KEY" \
  -H "Content-Type: image/jpeg" \
  --data-binary @garden.jpg
```

JPEG, PNG, GIF, WebP and AVIF work, up to 25 MB. The key needs a role that can add images, such as Writer or Editor. Keys made before images came to the web API can't add any: make a new one.

The answer has the image's `id` and `url`. Put the `id` in an image field, such as `cover`, or the `url` in Markdown: `![Rows of garlic](/media/…)`. A new image is private until a live page shows it, which `public` tells you. Sending a picture the site already has gives you that one.

Narrow the list with `?search=` for words in the name, description or caption, or `?missingAlt=true` for images without a description. A new description shows at once where the image is live, so for those the key has to be allowed to publish.

### Let a tool read the API

`/api/v1/openapi.json` describes every request, field and answer in [OpenAPI](https://www.openapis.org/) 3.1, a format many tools read. An API tester can list the requests for you, a code generator can write a client with exact types, and an AI assistant can work from it without guessing. Save it with your key:

```bash
curl -H "Authorization: Bearer YOUR_KEY" https://example.com/api/v1/openapi.json -o contentflurry.json
```

It's made for the key that asks, from your site's own content types. It leaves out what the key can't see or do, so get a new copy after you change a type, a role or the key.

### Hear about changes

To find out when something is published without asking over and over, add a [webhook](/guides/webhooks). Its message holds the item's id, ready for `GET /api/v1/content/posts/ID`.

### When something goes wrong

Errors are JSON with a `code`, what happened in `detail`, and how to fix it in `fix`. See [Error codes](/guides/error-codes).

- **401:** the key is missing, unknown or has ended.
- **403:** the key works but can't do this.
- **412:** someone changed the item first.
- **428:** the `If-Match` header is missing.
- **429:** more than 300 requests in a minute. Wait for the time in `Retry-After`.
