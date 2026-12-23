# Proofreading

What has to be right before something is published: is it ready for readers? A rule is data:

```ts
broker.rules.save(me, {
  type: "posts",
  when: [{ field: "categories", op: "oneOf", value: [news.id] }],
  must: [{ field: "cover", op: "filled" }],
});
```

People read it as a sentence, made by `ruleSentence` from the same data: "When “Categories” is News, “Cover” must be filled in."

| | |
| --- | --- |
| `type` | The kind of content it's about |
| `when` | When it counts. Empty means always |
| `must` | What has to be so |
| `any` | One of `must` is enough |

## Off, warn or stop

Each rule has a level. `warn` says what's wrong, and a person can publish anyway. `stop` holds it back for everyone, the owner included, until it's right or the rule is changed.

```ts
broker.rules.set(me, { [id]: "warn" });
```

## Comparing fields

The comparisons are the ones [roles](../access/README.md) use in `if`, and more that only make sense for writing, such as `shorter`, `contains` and `atLeast`. `ruleOps` says which fit a field. `parent.excerpt` is a field of the one item this one points to, and `than` compares with another field of the same item.

A pattern in `looks` is never a regular expression, so no rule can make the site slow.

## Ready-made checks

Some things no comparison could say, such as "every link works". A rule asks for them by name:

```ts
{ type: "posts", when: [], must: [{ check: "links" }] }
```

There are five: `pictures`, `links`, `headings`, `title` and `summary`. Each kind of content with pages starts with a rule for each one that fits it, set to off. They're found by `checkContent` in [`advice.ts`](advice.ts), which also shows them as advice while someone writes, whether or not a rule asks.

To add one, name it in [`ready.ts`](ready.ts), and say which advice belongs to it, which kinds it fits, and how to put it right.

## Suggestions

Claude and plugins can suggest a rule, and may leave a `value` out. It has the level `waiting`, and counts for nothing until someone who manages the site sets it.

## When something is gone

A rule about a field or kind that no longer exists has a `broken` reason and counts for nothing. Otherwise, nothing could ever be published again.

## Why it isn't a library yet

The rules read fields as [schema](../../../schema/README.md) describes them, and a library can only use other libraries. Schema stays a package because sites import its paths, so moving it would break them. The rules are general already, and they'll move once schema can.
