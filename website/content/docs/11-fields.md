---
title: Fields
section: Content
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
| `f.reference("categories")` | Another item |

`choice`, `media` and `reference` hold a list when you add `many: true`.

## Options they share

| Option | What it does |
|---|---|
| `label`, `help` | The words in the form |
| `required` | It can't be published without it |
| `default` | What a new item starts with, for text, numbers, yes or no, and choices |
| `unique` | No two items have the same |
| `indexed` | You can filter and sort by it. Without it, `query` and `sort` refuse the field |
| `sensitive` | Visitors and themes never get it. See below |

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
