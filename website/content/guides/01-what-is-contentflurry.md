---
title: What is ContentFlurry?
section: Concepts
order: 1
summary: A place for your website's posts, pages and pictures, like WordPress, made for people and AI working together.
---
You write in an editor, pick a theme, add plugins and publish to your own address. It's open source, and it runs on one small server.

![The editor with a post about planting garlic, and buttons to preview, save and update it.](../images/write-a-post.png)

## With Claude

Say what you want. Claude builds it, and you check it before it goes live.

> Make a website about my vegetable garden, with a blog and a contact form.

[Build my site](/guides/build-with-claude)

## With code

Say what your site holds. You get an editor, pages and an API for it.

```ts
recipes: {
  url: "/recipes/:slug",
  titleField: "title",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ from: "title", unique: true, required: true }),
    minutes: f.int({ indexed: true }),
  },
},
```

[Learn it in 20 minutes](/docs/learn-in-20-minutes)

## Is it ready?

It's an early build. Try it and build on it, but don't use it yet for an important site. It comes [as is](/disclaimer), without warranty.
