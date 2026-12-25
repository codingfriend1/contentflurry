---
title: Learn it in 20 minutes
section: Getting started
order: 4
summary: Build a small recipe site, and meet every part of ContentFlurry you'll use day to day.
---
You'll build a real thing: a recipe site with its own pages, a button visitors press, and a web API. Copy each piece, save, and look at your browser.

You'll learn how to:

- describe your own content type
- draw it with a theme
- find what you want to show
- add a feature with a plugin, and test it
- reach it all from another app

You need to know a little JavaScript and HTML. You don't need React, a database or an account anywhere.

## 1. Set up (3 minutes)

You need [Node.js](https://nodejs.org) 24.11 or newer.

```bash
npx create-contentflurry supper-club --no-start
cd supper-club
npx contentflurry new theme starter
npx contentflurry new plugin cooked
```

That's a whole site in a folder. Three things in it are yours to change:

| | |
|---|---|
| `contentflurry.config.ts` | What your site holds |
| `theme/` | How it looks |
| `plugins/cooked/` | What it can do |

## 2. Describe your content (3 minutes)

A recipe has a title, a time and some text. Say so in the settings file:

```ts contentflurry.config.ts
import { f } from "@contentflurry/schema";

export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "./theme",
  plugins: ["./plugins/cooked"],
  content: {
    recipes: {
      label: "Recipes",
      one: "Recipe",
      route: "/recipes/:slug",
      titleField: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        minutes: f.int({ label: "Minutes it takes", min: 1, indexed: true }),
        cover: f.media({ accept: ["image/*"] }),
        body: f.richText({ label: "How to make it" }),
      },
    },
  },
};
```

Now start it:

```bash
npm run dev
```

Your browser opens the admin, already signed in. Skip the welcome steps for now, then go to **Content → Recipes**, write two or three recipes and publish them. Give one of them 15 minutes.

**What just happened:** from those few lines you got an editor, drafts, history, search, a page for each recipe, and a list of them all at `http://localhost:4321/recipes`.

## 3. Draw the page (4 minutes)

A **layout** is a function. It gets the recipe as `doc` and returns HTML, written as JSX:

```tsx theme/layouts/Recipe.tsx
import { type LayoutProps, RichText, Slot } from "@contentflurry/theme-sdk";

export async function Recipe({ doc, content }: LayoutProps) {
  if (!doc) return null;
  const cover = await content.media.get(doc.cover);

  return (
    <article>
      <h1>{doc.title}</h1>
      <p>Ready in {doc.minutes} minutes</p>
      {cover && <img src={cover.url} alt={cover.alt} />}
      <RichText value={doc.body} />
      <Slot name="article.end" />
    </article>
  );
}
```

Tell the theme to use it for recipes. Everything else stays as the Starter theme has it:

```tsx theme/index.tsx
import { defineTheme } from "@contentflurry/theme-sdk";
import starter from "./index.original.tsx";
import { Recipe } from "./layouts/Recipe.tsx";

export default defineTheme({
  ...starter,
  layouts: { ...starter.layouts, recipes: Recipe },
});
```

Open one of your recipes and reload. That's your page.

**Good to know:** this runs on the server, so visitors get plain HTML and no JavaScript. A `Slot` is a place where plugins can show something. You'll fill it in step 5.

## 4. Find other content (3 minutes)

Let's suggest quick recipes under each one. A layout can be `async`, and `content.recipes.find` gets what you ask for:

```tsx theme/layouts/Recipe.tsx
import { type LayoutProps, RichText, Slot } from "@contentflurry/theme-sdk";

export async function Recipe({ doc, content }: LayoutProps) {
  if (!doc) return null;
  const cover = await content.media.get(doc.cover);
  const quick = await content.recipes.find({
    query: { minutes: { $lte: 20 }, id: { $ne: doc.id } },
    sort: { minutes: 1 },
    limit: 3,
  });

  return (
    <article>
      <h1>{doc.title}</h1>
      <p>Ready in {doc.minutes} minutes</p>
      {cover && <img src={cover.url} alt={cover.alt} />}
      <RichText value={doc.body} />
      <Slot name="article.end" />

      <h2>In a hurry?</h2>
      <ul>
        {quick.map((recipe) => (
          <li key={recipe.id}>
            <a href={recipe.url}>{recipe.title}</a>, {recipe.minutes} minutes
          </li>
        ))}
      </ul>
    </article>
  );
}
```

Read it aloud: *find recipes of 20 minutes or less, but not this one, quickest first, three at most.*

You'll use the same `content` everywhere: in themes, in plugins, and with the same words in the web API.

**Good to know:** pages are cached, and built again only when something they show changes. You never clear the cache yourself.

## 5. Add a feature (5 minutes)

Themes show things. **Plugins** do things. This one adds an "I cooked this" button and counts it:

```tsx plugins/cooked/plugin.tsx
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "cooked",
  version: "1.0.0",
  description: "Adds an “I cooked this” button to recipes.",

  // What it counts, once for each visitor.
  insights: { cooked: { label: "People who cooked it", onePer: "browser" } },

  // What it shows, and where.
  widgets: {
    button: {
      areas: ["article.end"],
      answers: true,
      render: async ({ doc, insights, actions }) => {
        if (doc?.type !== "recipes") return null;
        const { cooked } = await insights.get(doc.id);
        const mine = await insights.recorded("cooked", { id: doc.id });
        return (
          <form action={actions.cook} method="post">
            <button type="submit">{mine ? "You cooked this!" : "I cooked this"}</button>
            <span> {cooked} so far</span>
          </form>
        );
      },
    },
  },

  // What happens when someone presses the button.
  actions: {
    cook: async ({ doc, insights }) => {
      if (doc) await insights.record("cooked", { id: doc.id });
    },
  },
});
```

A plugin can do nothing until you say so. Open **Plugins** in the admin, read what it asks for and approve it. Then open a recipe and press the button.

The plugin doesn't describe recipes, because your settings file already does. It only adds to them.

Three words are all there is to it:

- A **widget** shows something.
- An **action** runs when a form is sent.
- Each function gets one object, and you take what you need from it: `doc`, `user`, `content`.

**Good to know:** a plugin runs in a sandbox. It can't read your files, your passwords or the network. If it breaks, your page still shows.

## 6. Prove it works (1 minute)

```ts plugins/cooked/plugin.test.ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("counts who cooked it", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  const soup = plugin.add("recipes", { title: "Soup", minutes: 20 });

  await plugin.action("cook", {}, { page: soup, name: "ada" });

  assert.match(await plugin.widget("button", { page: soup, name: "ada" }), /You cooked this!/);
  assert.match(await plugin.widget("button", { page: soup, name: "sam" }), /1 so far/);
});
```

```bash
npx contentflurry plugin test
```

It runs in the real sandbox, on a small site in memory. Nothing on your own site changes.

## 7. Use it from anywhere (1 minute)

Your recipes already have a web API. In the admin, go to **Staff → Outside tools**, choose **Make a key**, and give it the Editor role. Then, in another terminal:

```bash
curl -H "Authorization: Bearer YOUR_KEY" \
  "http://localhost:4321/api/v1/content/recipes?limit=2"
```

Want to see every request, and try them? Open **Staff → API** in the admin. Pick **Recipes**, open the first one and press **Run**. Your recipe fields are there too.

Other tools can read all of it as OpenAPI, at [localhost:4321/api/v1/openapi.json](http://localhost:4321/api/v1/openapi.json). It opens while you're signed in to the admin.

## You know how it works

That's most of ContentFlurry:

| You want to… | Use |
|---|---|
| Keep something new | A content type in `contentflurry.config.ts` |
| Change how it looks | A layout or styles in `theme/` |
| Show a list | `content.<type>.find()` |
| Let visitors do something | A plugin, with a widget and an action |
| Reach it from outside | The web API |

Where to next:

- [Building blocks](/docs/building-blocks) shows every part, each in a few lines.
- [Examples](/docs/class-sign-up) are whole features to copy, such as a class with limited places.
- [Publish your site](/guides/publish-and-host) when you're ready to show someone.
