# Cache

Keeps what was slow to make, such as a drawn page, until something it was made from changes.

```ts
import { cache } from "@contentflurry/cache";

const pages = cache<string>();

// The kept one, or it's made now. `uses` says what it was made from.
const blog = await pages.get("/blog", (uses) => {
  uses("posts");
  return drawBlog();
});

// A post was saved: everything made from posts goes, and nothing else.
pages.changed("posts");
```

- Whoever asks while one is being made gets that one, so it's made once.
- One that was being made while something changed isn't kept: it may show what just changed.
- `anything` (`"*"`) as a use means every change makes it out of date. `changed("*")` or `clear()` empties it all.

## Options

```ts
cache<Page>({
  on: true, // off, everything is made every time
  maxMemory: 64 * 1024 * 1024, // in bytes; the one nobody asked for longest goes first
  size: (name, page) => page.html.length * 2,
  keep: (page) => page.status < 500, // one that failed is made again next time
  limit: { most: 200, when: (name) => name.includes("?") }, // names anyone can make up
  outside: () => db.version(), // another program changed something: everything goes
  clock: () => Date.now(),
});
```

`get(name, make, { seconds: 60 })` lets one go after a time, for a part such as "Open now". `made(…)` gives the same with what it used and `current()`, for whoever keeps a copy, and `onChange(listener)` is told what changed, such as to tell a CDN.
