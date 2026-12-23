---
title: Fields
section: API
order: 11
summary: Every kind of field, and the few options they share. The same ones describe content, plugin settings and widget options.
---
`f` makes a field. The name says what it holds:

```ts
fields: {
  title: f.text({ required: true }),
  price: f.money({ currency: "USD" }),
  level: f.choice({ easy: "Easy", hard: "Hard" }, { default: "easy" }),
  cover: f.media({ accept: ["image/*"] }),
}
```

## Kinds

| Field | Holds |
|---|---|
| `f.text()` | A line of text, or more with `{ multiline: true }` |
| `f.richText()` | Formatted text, with the visual editor |
| `f.slug({ from: "title" })` | The last part of the address, made from another field when you leave it out |
| `f.number()`, `f.int()` | A number, or a whole one. Takes `min` and `max` |
| `f.money({ currency: "USD" })` | An amount. People type 12.50, and your code gets `1250` cents |
| `f.boolean()` | Yes or no |
| `f.choice({ s: "Small", m: "Medium" })` | One of a few, with the words people see. `f.choice(["S", "M"])` when those are the same |
| `f.datetime()` | A date and time |
| `f.url()` | A web address, checked |
| `f.media()` | An image or file from the library. Your code gets its id |
| `f.reference("categories")` | Another item. `f.reference(["posts", "pages"])` links to one of several types |

`choice`, `media` and `reference` hold a list when you add `many: true`.

## Options they share

| Option | What it does |
|---|---|
| `label`, `help` | The words in the form |
| `required` | It can't be published without it |
| `default` | What a new item starts with, for text, numbers, yes or no, and choices |
| `unique` | No two items have the same |
| `indexed` | You can filter and sort by it. Without it, `query` and `sort` refuse the field |
| `sensitive` | Visitors and themes never get it. [See below](#keep-a-field-secret) |
| `explicit` | Words from outside, such as a stranger's review. [See below](#words-from-outside) |
| `bySite` | Only the site sets it, such as whether a message came from someone who works here. No form asks for it, and a request that sends it is refused. Your plugin can set it on its own types |
| `eraseOnRequest` | It's erased when the person it's about asks. [See below](#erase-what-says-who-someone-is) |

## Keep a field secret

Mark what visitors must never see, such as a phone number:

```ts
phone: f.text({ label: "Phone", sensitive: true }),
```

- **A theme doesn't get it**, so a page can't show it by mistake.
- **A plugin has to ask for that field by name.** A plain `find()` gives everything but the phone number:

```ts
content.patients.find({ fields: { name: true, phone: true } });
```

The owner reads that it's sensitive before they approve it. Without that, the field is left out, and a plugin that asks for it, filters by it or sorts by it is refused.

## Words from outside

Mark words someone outside wrote, such as a review a visitor sends:

```ts
words: f.text({ label: "Review", explicit: true }),
```

- **Anyone sees it once it's live**, as with any other field.
- **A role has to name it** to see it before then or to change it. "Every field" doesn't include it.
- **An AI helper or a plugin always has to ask for it by name**, so it doesn't read instructions a stranger wrote without the owner choosing that.
- It isn't searched, and it can't be what names an item, so give the type a `titleField`.

## Erase what says who someone is

Some items are about one person, such as an order or a sign-up. Say on each field that tells who it is when to erase it:

```ts
email: f.email({ eraseOnRequest: true, autoEraseAfterDays: 3650 }),
name: f.text({ eraseOnRequest: true, requiredPreservationDays: 90, autoEraseAfterDays: 3650 }),
```

| Option | What it means |
|---|---|
| `eraseOnRequest` | Empty the field when the person asks to be erased. The rest of the item stays |
| `requiredPreservationDays` | Only when something requires it: how many days the field stays even when they ask. Left out, it goes right away |
| `autoEraseAfterDays` | Empty it after this many days, even if nobody asks |

If Ada asks on day 10, her email goes right away. Her name goes on day 90, by itself. Days count from when the item last changed.

- **These are starting values.** The owner can change the days for every plugin under **Site health → Privacy**, such as when the law changes, and an update of your plugin doesn't undo that.
- **Write it once** when several fields share it: `const buyer = { eraseOnRequest: true, autoEraseAfterDays: 3650 }`, then `f.email(buyer)` and `f.text(buyer)`.
- **One of them has to be an `f.email`**, so the site can find what's about someone. Keep it at least as long as the others. A second address, such as a gift's recipient, is an `f.text`.
- **Preserve only what you must**, such as a delivery address while the parcel can still come back. The owner reads it before they approve your plugin.
- **When they ask for a copy of their data**, the whole item is in it.

### What has to stay on an invoice

Point at the owner's setting. They choose their country on the Privacy page, which fills in the years, and your plugin follows:

```ts
import { f, settings } from "@contentflurry/plugin-sdk";

const company = f.text({
  eraseOnRequest: true,
  requiredPreservationDays: settings.site.taxRecordPreservationDays,
  autoEraseAfterDays: 3650,
});
```

These options say when a field goes, and `sensitive` says who sees it. A field can have both:

```ts
phone: f.text({ sensitive: true, eraseOnRequest: true, autoEraseAfterDays: 365 }),
```
