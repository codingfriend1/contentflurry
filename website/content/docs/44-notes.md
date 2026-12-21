---
title: Notes in the text
section: More for plugins
order: 44
summary: Give words a note that opens when someone presses them, such as what a term means.
---
`find` gets the text of the page in parts, and returns which words open a note:

```ts plugins/terms/plugin.ts
import { definePlugin } from "@contentflurry/plugin-sdk";

const terms: Record<string, string> = {
  roux: "Flour and butter, cooked together to thicken a sauce.",
};

export default definePlugin({
  name: "terms",
  version: "1.0.0",
  description: "Explains cooking terms when someone presses them.",
  notes: {
    find: ({ texts }) => ({
      notes: Object.entries(terms)
        .filter(([term]) => texts.some((text) => text.includes(term)))
        .map(([term, text]) => ({ find: term, title: term, text })),
    }),
  },
});
```

- **`find`** in a note is the words exactly as they are in the text. Every place they're in opens the same note.
- **A note** has a `text`, and can have a `title` and a `link: { href, text }`.
- **Headings, links and code** never get a note.

## Look something up first

A page can't wait for another service. So return what you don't have as `missing`. A few seconds later `prepare` gets it, and the page is drawn again with what you store:

```ts
notes: {
  find: async ({ texts, content }) => {
    const notes = [];
    const missing = [];
    for (const term of ["roux", "braise"]) {
      if (!texts.some((text) => text.includes(term))) continue;
      const word = await content.plugins.terms.word.get({ query: { slug: term } });
      if (word) notes.push({ find: term, title: term, text: word.meaning });
      else missing.push(term);
    }
    return { notes, missing };
  },
  prepare: async ({ missing, services, content }) => {
    for (const term of missing) {
      const answer = await services.dictionary.get(`/words/${term}`);
      if (!answer.ok) throw new Error(`The dictionary answered ${answer.status}.`);
      const { meaning } = answer.json();
      const word = await content.plugins.terms.word.create({ title: term, slug: term, meaning });
      await content.plugins.terms.word.publish(word.id);
    }
  },
},
```
