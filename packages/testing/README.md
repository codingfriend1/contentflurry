# Tests

```bash
pnpm test                # everything without a browser
pnpm test access         # only the files with that in their name
pnpm test:e2e            # a real site in Chrome, which has to be installed
```

Most tests are beside the code, in each package's `test` folder. This package has what they share, and the tests about a whole site.

## A site to test with

```ts
import { testSite } from "@contentflurry/testing/test-site.ts";

const { site, owner, close } = await testSite();
const post = site.broker.createDraft(owner, "posts", { title: "Hello", slug: "hello" });
const page = await site.app.request("/blog/hello");
close();
```

It's the real thing in a folder of its own. Email, npm and other servers are replaced, so nothing leaves the computer. `fill({ site, owner })` puts something on every page of the admin.

## Tests that cover everything

Some tests find what to check by themselves, so something new is covered without anyone remembering to add it:

| | |
| --- | --- |
| [`who-may-what`](test/who-may-what.test.ts) | Every page and form of the admin, as each role. Answers are in [`who-may-what.md`](test/who-may-what.md) |
| [`odd-input`](test/odd-input.test.ts) | Strange values sent to every address |
| [`many-posts`](test/many-posts.test.ts) | A site with a lot in it |
| [`accessibility`](e2e/accessibility.test.ts) | Every page it can reach by following links, against WCAG 2.2 AA |
| [Cache](../render/test/renderer.test.ts) | Kept and fresh pages are the same after many random changes |
| [Invariants](../core/test/invariants.test.ts) | Only the broker imports the database |

When a page or a permission changes on purpose, run `pnpm test who-may-what -u` and read what changed in the file. That's the review of who can do what.

`everyday` and `running-the-site` in [`e2e/`](e2e/) do what people do: write, publish, upload, invite, update. A script error or a blocked file on any page fails them.

## Writing one

Test what someone would notice, through the broker or an address, not how it's built inside. A fix starts with a test that fails without it.
