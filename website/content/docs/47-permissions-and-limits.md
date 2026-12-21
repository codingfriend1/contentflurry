---
title: Permissions and limits
section: Plugins
order: 47
summary: What a plugin can ask for, and how much it can use.
---
You don't list what your plugin needs. ContentFlurry reads your code, and shows the owner what it found in plain words:

```ts
const latest = await content.posts.find({
  query: { categories: { slug: "grace" } },
  fields: { title: true },
});
```

> Read the title and categories of your posts (published), only where categories has “grace”

The plugin then gets that and nothing more. If a new version needs more, it waits until the owner approves it.

See what yours asks for at any time, and [how risky](/guides/plugins#how-risky-a-plugin-is) owners see it is:

```bash
npx contentflurry plugin test guestbook
```

## Ask for less

Owners trust a short list with a low risk. The whole plugin gets the level of its riskiest line, so one `publish()` you could do without makes it high. These make yours shorter:

- **Name the `fields` you use**, or the plugin asks to read all of them.
- **Put what's always the same in `query`**, such as a category or `featured: true`. A constant works too, and so does [a setting](#let-the-owner-choose). What a visitor sends doesn't, since it limits nothing.
- **Leave out `drafts`** unless you need what isn't live.
- **Email people without finding them first:** `people.members.find().email(…)` doesn't show you who they are, so the owner only approves the email.

## Let the owner choose

Use one of your `settings` in a `query`, and the limit follows what the owner picks:

```ts
settings: { category: f.text({ label: "Category", default: "grace" }) },
```

```ts
content.posts.find({ query: { categories: { slug: options.category } } });
```

> Read your posts (published), only where categories has what you choose under “Category” (“grace” until you do)

When they pick another category, no new approval is needed. With an empty setting it finds nothing.

> Pass the setting as it is. After `options.category || "news"`, ContentFlurry can't tell, and asks for all posts.

## Say it yourself

Sometimes only the running code knows, such as when a setting picks the content type:

```ts
const items = await content[options.type].find();
```

Then list it. It's added to what ContentFlurry finds, and reads the same as [a role](/guides/roles-and-teams#make-a-role):

```ts
permissions: [
  { can: ["see"], tables: ["posts", "events"] },
],
```

If something is missing, the call is refused, and the error shows the line to add.

| Part | What it says | Left out |
|---|---|---|
| `can` | `see`, `create`, `write` or `delete`. For people also `email` and `ban` | |
| `tables` | Content types, or `all` of them | |
| `fields` | The fields it opens. `published` is publishing | All but [sensitive ones](/docs/fields#keep-a-field-secret) |
| `if` | Only items like these. `true` is all, with drafts | What's live, when it only sees |
| `whose` | `own` is only what your plugin made | Anyone's |

Conditions work as in `find`:

```ts
permissions: [
  { can: ["see"], tables: ["posts"], if: { published: true, categories: { slug: "grace" } } },
  { can: ["write"], tables: ["events"], fields: ["seats"], if: { startsAt: { $gt: "2027-01-01" } } },
],
```

To use a setting there, write a function:

```ts
permissions: ({ options }) => [
  { can: ["see"], tables: ["posts"], if: { published: true, categories: { slug: options.category } } },
],
```

These tables aren't content:

| Table | `can` |
|---|---|
| `comments` | `see` |
| `images` | `see`, `create` |
| `readers` | `see` what's counted about every item, in totals |
| `groups` | `create` ones your definition doesn't name |
| `owner` | `email` |
| `staff` | `see` without addresses, `email` |
| `members` | `see`, `email`, `ban`, `delete` |
| `subscribers` | `see`, `create` (asks them to confirm), `email`, `delete` |

## The owner can allow less

**Plugins → Let it do less** limits a plugin to a role, down to single fields. Lists then leave out what it may no longer see, so write your plugin to work with an empty one.

## What needs none

Your own types, events, counts, groups and kinds of people. The owner still reads which pages your plugin adds, which services it contacts, and how often it runs by itself.

## Limits

| | |
|---|---|
| Time for one call | 1 second of work. On a busy server it can take up to 6 seconds, not counting services it waits for |
| Memory | 32 MB |
| Items from one `find` | 50 unless you say, and 500 at most |
| Items one change can be about | 1,000 |
| Emails | 100 an hour, and 5 an hour to one address |
| Requests to services | 500 an hour, and 10 in one call |
| Events sent in one call | 20, of 10,000 characters each |

Each call starts in a fresh sandbox, so nothing you keep in a variable is there next time. Use [content or `storage`](/docs/plugin-content).

A plugin whose forms or widgets fail three times in a row is turned off, and the owner is told. With `npx contentflurry dev` it stays on, so you can keep trying.
