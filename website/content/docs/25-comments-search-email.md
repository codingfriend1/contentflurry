---
title: Comments, search and email
section: Themes
order: 25
summary: Three things a theme can draw its own way. All of them work without you doing anything.
---
## Comments

Put this after the article. It shows nothing until the owner turns [comments](/guides/comments) on:

```tsx
<Comments doc={doc} />
```

It draws the comments, the answers and the form, as plain HTML with no script. Style `.comments`, `.comment`, `.comment-replies`, `.comment-badge` and `.comment-form`. The end of `styles.css` in either built-in theme has all of them.

To draw them yourself, use `commentsOf(doc)`. It gives `{ count, open, threads }`, or null. Post the form to `/account/comment` with `on` (the page's id), `name` and `text`.

## Search

A `search` layout gets the visitor's words and what was found:

```tsx theme/layouts/Search.tsx
import { Highlight, type LayoutProps } from "@contentflurry/theme-sdk";

export function Search({ search }: LayoutProps) {
  if (!search) return null;
  return (
    <section>
      <h1>Results for “{search.query}”</h1>
      {search.close && <p>No page has every word. These come closest.</p>}
      <ol>
        {search.results.map((page, i) => (
          <li key={page.id} id={`result-${i + 1}`}>
            <a href={page.url}>{page.title}</a>
            <Highlight text={page.snippet} />
          </li>
        ))}
      </ol>
      {search.more && <a href={search.more}>Show more</a>}
    </section>
  );
}
```

## Members

`user.isSignedIn` is true or false on a site with [members](/guides/members), and null on one without:

```tsx
{user.isSignedIn !== null && <a href="/account">{user.isSignedIn ? "Your account" : "Sign in"}</a>}
```

You don't have to hide pages that are only for members. `content` leaves them out for everyone else.

## The email to subscribers

If the site [emails new posts](/guides/subscribers), your theme can draw that email. Add `email.tsx` next to `index.tsx`:

```tsx theme/email.tsx
import type { EmailProps } from "@contentflurry/theme-sdk";

export default function Email({ settings, posts, opening, footer, stopUrl }: EmailProps) {
  return (
    <html lang="en">
      <body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto">
        <h1>{settings.site.title}</h1>
        {opening ? <p>{opening}</p> : null}
        {posts.map((post) => (
          <p key={post.id}>
            <a href={post.url}>{post.title}</a>
          </p>
        ))}
        <small>
          {footer} <a href={stopUrl}>Stop these emails</a>
        </small>
      </body>
    </html>
  );
}
```

- **Put styles on each element.** Many mail apps leave out style sheets and web fonts.
- **Write addresses as you do on pages.** The site makes them whole.
- **`stopUrl`** becomes each person's own link. If you leave it out, the site adds a line with it.
- **If it fails**, people get the plain design, so nobody misses a post.

The owner sees it under **Audience → Subscribers → Look**.
