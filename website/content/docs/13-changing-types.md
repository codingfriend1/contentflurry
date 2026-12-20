---
title: Change a type later
section: Content
order: 13
summary: Rename a field, change its kind or take it out, without losing what people wrote.
---
Change the fields in `contentflurry.config.ts` and restart. What people already wrote is never thrown away.

## Give a field a new name

Say what it was called before:

```ts
venue: f.text({ renamedFrom: "place" }),
```

At the next start, everything under `place` moves to `venue`: what's live, drafts and the history. Roles, publishing rules and saved views follow. ContentFlurry makes a backup first.

Your theme's files still say the old name, so change it there too. You can take `renamedFrom` out once every copy of your site has started with it.

## Change its kind

These lose nothing, so they happen by themselves, after a backup:

| From | To |
|---|---|
| One reference or image | Several, with `many: true` |
| Several, when no item has more than one | One |
| `f.text()` | `f.richText()` |
| `f.number()` | `f.text()` |
| `f.text()`, when it's only a number | `f.number()` |

## Take it out, or anything else

What was there stays saved, but no longer shows. **Site health** lists it, with how many items have it and how to get it back: put the field back, or add `renamedFrom` to the one that replaced it.

## Make it required

What's live stays live. The next time someone publishes an item without it, they're asked to fill it in.

> `renamedFrom` is for types in your settings file. It does nothing in a plugin's types yet.
