# Proofreading

Rules of what has to be right in a record before it goes out, such as "when the rating is low, the title must say why". A rule is data, so people can write one in a form, and it reads as a sentence:

```ts
import { ruleFixes, ruleProblem, ruleSentence } from "@contentflurry/proofreading";

const rule = {
  type: "reviews",
  when: [{ field: "rating", op: "less", value: 3 }],
  must: [{ field: "title", op: "longer", value: 5 }],
};

ruleProblem(rule, { types, allowed: ["reviews"], checksOf: () => [] }); // null: it can be saved
ruleSentence(rule, words); // When “Rating” is less than 3, “Title” must be longer than 5 letters.
ruleFixes(rule, review, world); // [{ field: "title", fix: "“Title” must be longer than 5 letters, because …" }]
```

`types` describes each kind of record by its fields, as [collections](../collections/README.md) does.

| | |
| --- | --- |
| `type` | The kind of record it's about |
| `when` | When it counts. Empty means always |
| `must` | What has to be so |
| `any` | One of `must` is enough |

## Comparing fields

The comparisons are the ones permissions use in `if` ([authorization](../authorization/README.md)), and more that only make sense for writing, such as `shorter`, `contains` and `atLeast`. `ruleOps` says which fit a field. `author.bio` is a field of the one record this one points to, and `than` compares with another field of the same record.

A pattern in `looks` is never a regular expression, so no rule can make an app slow: `#` is a digit, `@` a letter and `*` anything.

## What the app gives it

- **`textOf`** turns a value into its words, such as rich text, to compare and measure it.
- **Ready-made checks** are what no comparison could say, such as "every link works". A rule names one with `{ check: "links" }`. The app says which a kind of record has (`checksOf`), what each one asks in words (`says`), and what it found in a record (`found`).
- **`nameOf`** names a chosen record in a sentence, such as a category. **`live`** gives the record another one points to.

## Why a rule can't count

`ruleProblem` says why a rule can't be saved, such as a field that doesn't exist or a value that doesn't fit it. With `blanks`, a value may be left out for someone to fill in later, as in a suggestion.
