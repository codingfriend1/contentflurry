# Content types

Describe a kind of content once. The admin's form, the checks, the web API, Claude's tools and the theme's data all follow from it.

```ts
import { f, type } from "@contentflurry/schema";

export const recipe = type.collection({
  route: "/recipes/:slug",
  title: "title",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ from: "title", unique: true, required: true }),
    cover: f.media(),
    minutes: f.int({ min: 1, indexed: true }),
    level: f.choice({ easy: "Easy", hard: "Takes practice" }),
    categories: f.reference("category", { many: true }),
    method: f.richText(),
  },
});
```

`type.collection` has any number of items. `type.singleton` has one, such as the site's settings. With a `route`, each item gets a page. `title` names the field people recognize it by.

## Fields

| | Holds | Options of its own |
| --- | --- | --- |
| `f.text`, `f.email` | Plain text | `multiline`, `maxLength`, `placeholder`, `default`, `format: "timeZone"` |
| `f.richText` | Formatted text, as ProseMirror JSON | |
| `f.slug` | The last part of an address | `from` |
| `f.number`, `f.int` | A number | `min`, `max`, `step`, `default` |
| `f.boolean` | Yes or no | `default` |
| `f.datetime` | A moment, in ISO 8601 | |
| `f.choice` | One of a few, or several with `many` | `many`, `default` |
| `f.url` | A web, email or phone link, or an address on the site | |
| `f.media` | The id of an image, or several with `many` | `many`, `accept` |
| `f.reference` | The id of another item, or several with `many` | `many`, `onDelete` |
| `f.json` | Anything JSON can hold | |

Every field also takes `label`, `help`, `group`, `required`, `unique`, `indexed`, `localized` and `renamedFrom`. Sorting and filtering need a field that's `indexed` or `unique`.

The same fields describe the settings of [plugins](../plugins/README.md) and themes. `Holds<typeof field>` is the type of what's in one.

## Change a type

Change it in the settings file and start the site again. There are no migrations to write. To rename a field, say what it was called:

```ts
intro: f.text({ renamedFrom: "excerpt" }),
```

## What it makes

| | |
| --- | --- |
| `typeToZod(type)` | Checks an item. A draft can leave required fields empty; publishing can't |
| `startingData(type)` | What a new item starts with |
| `plainFieldSchema(field)` | JSON Schema for the web API |
| `builtInTypes` | `page`, `post`, `person`, `category`, `tag`, `navigation`, `design` and `site` |

[`f.ts`](src/f.ts) imports nothing, because plugins load it inside their sandbox.
