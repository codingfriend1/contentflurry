---
title: Add posts from a spreadsheet
section: Examples
order: 77
summary: Turn each row into a draft you can check before it goes live.
---
**You'll use:** the web API, to write.

Save your spreadsheet as CSV, with `title` and `body` in the first row:

```text posts.csv
title,body
Tomato soup,Warm and **quick**.
Garlic bread,Best with soup.
```

[Make a key](/docs/web-api#make-a-key) with the Writer role, and run this with Node.js:

```js add-posts.mjs
import { readFileSync } from "node:fs";

const site = process.env.SITE ?? "http://localhost:4321";
const rows = readFileSync("posts.csv", "utf8").trim().split("\n").slice(1);

for (const row of rows) {
  const at = row.indexOf(",");
  const title = row.slice(0, at);
  const body = row.slice(at + 1);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

  const answer = await fetch(`${site}/api/v1/content/posts`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.SITE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields: { title, slug, body } }),
  });
  const result = await answer.json();
  console.log(answer.ok ? `✓ ${title}` : `✗ ${title}: ${result.detail} ${result.fix}`);
}
```

```bash
SITE_KEY=YOUR_KEY node add-posts.mjs
```

Each one is a draft under **Posts**. Nothing is live until you publish it.

**Make it yours:** for text with commas or quotes in the first column, read the file with a CSV package such as [csv-parse](https://www.npmjs.com/package/csv-parse).
