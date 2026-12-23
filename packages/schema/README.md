# Content types

Describe a kind of content once. The admin's form, the checks, the web API, Claude's tools and the theme's data all follow from it.

```ts
import { type ContentType, f } from "@contentflurry/schema";

export const recipes: ContentType = {
  label: "Recipes",
  one: "Recipe",
  url: "/recipes/:slug",
  titleField: "title",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ from: "title", unique: true, required: true }),
    cover: f.media(),
    minutes: f.int({ min: 1, indexed: true }),
    level: f.choice({ easy: "Easy", hard: "Takes practice" }),
    categories: f.reference("categories", { many: true }),
    method: f.richText(),
  },
};
```

That's how a site's settings file and a plugin describe a kind of content, under the name code uses for several of them. `url` gives each item a page, `public: true` lets anyone read them without pages, and with neither they're private. `single: true` means there's only one, such as the site's settings. `titleField` names the field people recognize an item by.

Inside, the site reads it with `toTypeDef` as a `TypeDef`, the shape the rest of the code uses: `kind` is `collection` or `singleton`, `route` is the page address, `shown` means public and `title` is the title field. The built-in types are written that way with `type.collection` and `type.singleton`.

## Fields

| | Holds | Options of its own |
| --- | --- | --- |
| `f.text`, `f.email` | Plain text | `multiline`, `maxLength`, `placeholder`, `default`, `format: "timeZone"` |
| `f.richText` | Formatted text, as ProseMirror JSON | |
| `f.slug` | The last part of an address | `from` |
| `f.number`, `f.int` | A number | `min`, `max`, `step`, `default` |
| `f.money` | An amount, saved in the currency's smallest unit, so $12.50 is `1250` | `currency`, `min`, `max`, `default` |
| `f.boolean` | Yes or no | `default` |
| `f.datetime` | A moment, in ISO 8601 | |
| `f.choice` | One of a few, or several with `many` | `many`, `default` |
| `f.url` | A web, email or phone link, or an address on the site | |
| `f.media` | The id of an image, or several with `many` | `many`, `accept` |
| `f.reference` | The id of another item, or several with `many` | `many`, `onDelete` |
| `f.json` | Anything JSON can hold | |

Every field also takes `label`, `help`, `group`, `required`, `unique`, `indexed`, `localized`, `sensitive`, `eraseOnRequest`, `requiredPreservationDays`, `autoEraseAfterDays` and `renamedFrom`. Sorting and filtering need a field that's `indexed` or `unique`.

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
| `check(fields, values)` | What's wrong, in a plain sentence for each field |

It knows how to describe a kind, and nothing about which kinds a site has. Pages, posts, categories, tags, menus, design and the site's settings are in core, in [`built-in-types.ts`](../core/src/content/built-in-types.ts).

[`f.ts`](src/f.ts) imports nothing, because plugins load it inside their sandbox.
