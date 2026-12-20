---
title: Permissions and limits
section: Plugins
order: 47
summary: What a plugin can ask for, and how much it can use.
---
List what you need. The owner reads each one in plain words:

```ts
permissions: ["content:read:posts", "people:email:owner"],
```

## Content

Put a type in place of `posts`, or `*` for every kind except comments and what other plugins collected.

| Permission | Lets you |
|---|---|
| `content:read:posts` | Read what's live |
| `content:readDrafts:posts` | Read drafts too |
| `content:write:posts` | Create and change drafts |
| `content:publish:posts` | Publish and unpublish |
| `content:delete:posts` | Move to the trash |
| `content:read:patients.phone` | Read one [sensitive field](/docs/fields#keep-a-field-secret). `readDrafts` and `write` work the same way |
| `media:read`, `media:write` | See images, add images |

## People

| Permission | Lets you |
|---|---|
| `people:read:members`, `…:staff`, `…:subscribers` | Find them. Staff without addresses |
| `people:create:subscribers` | Ask someone to confirm they want new posts |
| `people:email:owner` | Email the owner, and nobody else |
| `people:email:members`, `…:staff`, `…:subscribers` | Email them, without their addresses |
| `people:ban:members` | Ban and unban |
| `people:remove:members`, `…:subscribers` | Erase, or take off the list |
| `groups:create` | Make groups your definition doesn't name |

## Readers

| Permission | Lets you |
|---|---|
| `readers:read` | Read what's counted about every item, in totals |

## What needs none

Your own types, votes, polls, tallies, counts, groups and kinds of people. The owner still reads about them, since ContentFlurry works that out from your plugin: pages it adds, services it contacts, code it runs in visitors' browsers, and how often it runs by itself.

## Limits

| | |
|---|---|
| Time for one call | 1 second, not counting services it waits for |
| Memory | 32 MB |
| Items from one `find` | 50 unless you say, and 500 at most |
| Items one change can be about | 1,000 |
| Emails | 100 an hour, and 5 an hour to one address |
| Requests to services | 500 an hour, and 10 in one call |
| Events sent in one call | 20, of 10,000 characters each |

Each call starts in a fresh sandbox, so nothing you keep in a variable is there next time. Use [content or `storage`](/docs/plugin-content).

A plugin whose forms or widgets fail three times in a row is turned off, and the owner is told. With `npx contentflurry dev` it stays on, so you can keep trying.
