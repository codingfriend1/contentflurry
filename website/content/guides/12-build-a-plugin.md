---
title: Build a plugin
section: Build
order: 23
summary: Add forms, your own data and widgets, with permissions the owner approves.
---
A plugin adds features: a signup form, a contact form, a new kind of data. Plugins are TypeScript files that run in the same WebAssembly sandbox as themes. They can only do what the site owner approved.

## Start one

In your site's folder:

```bash
npx contentflurry new plugin guestbook
```

This makes `plugins/guestbook` with a plugin that already works and a test for it, and adds it to your settings file. Start your site (or restart it), open **Plugins** in the admin and approve it.

From then on, change `plugin.tsx` and save. While your site runs with `npx contentflurry dev`, it picks up the change by itself: reload the page to see it. If you save something that can't work, the site keeps using the plugin as it was, and the terminal says what's wrong, with the file and line:

```text
The plugin in guestbook can't be loaded: Expected ',', got ';' (plugin.tsx, line 27: return { message: "Thanks" ;)
```

Code editors such as VS Code suggest what you can write and mark mistakes as you type, because of the `tsconfig.json` in your site's folder. `new plugin` makes one if your site doesn't have it yet.

A site that's online doesn't watch its files. Restart it after you change a plugin there.

## A small plugin

`~/my-site/plugins/guestbook/plugin.tsx`:

```tsx
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "guestbook",
  version: "1.0.0",
  description: "Adds a guestbook form to the bottom of every page and keeps the entries on your site.",
  types: {
    guestbook_entry: type.collection({
      title: "message",
      fields: { message: f.text({ required: true, multiline: true }) },
    }),
  },
  widgets: {
    form: {
      areas: ["footer", "*"],
      render: ({ actions }) => (
        <form action={actions.sign} method="post">
          <label for="gb">Leave a note</label>
          <textarea id="gb" name="message" required />
          <button type="submit">Sign</button>
        </form>
      ),
    },
  },
  actions: {
    sign: async ({ req, content }) => {
      const message = (req.form().message ?? "").trim().slice(0, 1000);
      if (message) await content.guestbook_entry.create({ message });
      return { message: "Thanks for signing!" };
    },
  },
});
```

A **widget** is something your plugin shows on a page, and an **action** is something visitors can do. Each has its function right where it's named.

`contentflurry new plugin` adds it to your settings file. If you made the folder yourself, add it there with `plugins: ["./plugins/guestbook"]` and restart.

A plugin's name is its own: it decides whose data and events are whose. If two plugins have the same one, the site keeps the first and tells you why the other didn't load.

## What your functions get

Each function in your plugin gets one object. Take out what you need:

```ts
sign: async ({ req, content, options }) => { /* … */ }
```

| Name | What it is |
|---|---|
| `doc` | What it's about: the item whose page a widget or form is on, what an event happened to, or what's about to be published. Its fields are on it, such as `doc.title`. Null when it's about nothing in particular |
| `content` | The site's content. See [below](#work-with-content) |
| `media` | Images: `media.get(doc.cover)`, and `media.create` to [keep one from a service](#contact-an-outside-service) |
| `actions` | The address of each of your actions, for a form: `<form action={actions.sign} method="post">` |
| `options` | What the owner chose in [your settings](#let-the-owner-change-things) |
| `settings.site` | The site's own settings, such as `settings.site.title` |
| `people`, `groups` | [Members, subscribers and kinds of your own](#find-people-and-keep-a-list-of-your-own), and [groups](#put-members-in-a-group-such-as-supporters) to put them in |
| `user` | Whoever is using the site: `user.isSignedIn`, `user.me`, and [what you keep for them](#keep-something-for-a-visitor-such-as-a-cart) |
| `req` | What was sent: `req.form()`, `req.query("days")`, `req.header("x-id")`, `req.text()` and `req.json()` |
| `event` | What happened, in [events](#react-to-what-happens) and schedules: its `id`, `name`, `at` and `data` |
| `widget.area` | The place on the page a widget is drawn for, such as `footer` |
| `path` | The address of the page, such as `/about` |
| `events`, `services`, `insights`, `counts`, `storage` | Each is described below |
| `email` | [Email someone](#email-people) who gave you their address |
| `now`, `today`, `locale`, `siteUrl`, `money`, `log` | The time, the day where the site is, the language of `doc` such as `en`, the site's address, an amount written for people, and a line in the site's log |

`doc` has all its fields when your plugin may read that kind of content, with `content:read:posts` for a post. Without that permission it has only its `id`, `type`, `url` and `status`, which is enough for a heart or a form.

## The parts

- **`types`**: content the plugin owns, named after it: `guestbook_entry`, or just `guestbook`. They show up in the admin, and they're private: only people who manage the site can read them, and Claude or another plugin can't unless you grant that type by name. For content that visitors read, [give them pages](#bring-a-kind-of-content).
- **`settings`**: what the owner can change in the admin, such as a heading. See [below](#let-the-owner-change-things).
- **`widgets`**: what it shows on pages. `areas` says [where each one starts](#choose-where-it-starts), and the owner can move or hide it. `render` returns [JSX](#write-it-in-jsx), text, or nothing. It gets the page's address as `path` and the post or page it is as `doc`, so it can show on some pages only.
- **`actions`**: what visitors can do, by sending a form to `actions.<name>`, which is `POST /_p/<plugin>/<action>`. The site checks that the form came from itself and limits how often it's sent.
- **`webhooks`**: what a service tells the site, such as a payment. See [below](#hear-from-a-service).
- **`admin`**: pages of its own in the admin. See [below](#add-a-page-to-the-admin).
- **`notes`**: words in the text that open a note. See [below](#explain-words-in-the-text).
- **`interactive/`**: a folder of parts that run in the visitor's browser. See [below](#run-code-in-the-visitors-browser).
- **`votes`**, **`polls`** and **`insights`**: what visitors can give an item, what they answer, and tallies you keep. See [below](#let-visitors-press-something).
- **`before`**: what it checks before something is published, to warn about it. See [below](#check-before-publishing).
- **`suggests`**: rules for publishing the owner can turn on. See [below](#suggest-rules-for-publishing).
- **`events`**: things on the site the plugin reacts to. See [below](#react-to-what-happens).
- **`sends`**: what it tells other plugins. See [below](#work-with-other-plugins).
- **`schedules`**: what it does by itself, such as every morning. See [below](#run-on-a-schedule).
- **`services`**: other companies' services it contacts. See [below](#contact-an-outside-service).
- **`permissions`**: anything beyond its own types, like `content:read:posts`. Here's [the full list](https://github.com/codingfriend1/contentflurry/blob/main/packages/plugins/README.md#what-a-plugin-may-do).

### Sensitive fields

A field marked `sensitive`, such as a patient's phone number, stays closed when a plugin may read the rest of the item. `content:read:patients` gives everything but that field, and so does `content:read:*`. Ask for it by name:

```ts
permissions: ["content:read:patients", "content:read:patients.phone"],
```

The owner sees a line of its own for it, and approves it or not. `readDrafts` and `write` work the same way. Without it, the field isn't in what you get, and asking for it, filtering by it or sorting by it is refused, with the same answer whether a guess is right or wrong.

The fields of your own types can be sensitive too. Your plugin sees those, and themes and other plugins don't.

## Write it in JSX

What a widget or an admin page shows is written like HTML, with `{…}` around anything that's worked out. Give a file with JSX in it the ending `.tsx`. A plugin starts in `plugin.tsx`, or in `plugin.ts` when it shows nothing.

```tsx
const Price = ({ cents }: { cents: number }) => <strong>${(cents / 100).toFixed(2)}</strong>;

render: async ({ content }) => {
  const mugs = await content.shop_mug.find();
  return (
    <ul class="cf-mugs">
      {mugs.map((mug) => (
        <li key={mug.id}>
          {mug.title} <Price cents={mug.price} />
        </li>
      ))}
    </ul>
  );
},
```

- **Components** are functions that start with a capital letter. They can be `async`, and can be in other files of your plugin.
- **It's drawn on the server**, and the site keeps only safe HTML: no scripts, styles or frames. So `onClick` doesn't work, and you're told so. Use a form that sends to an action, or [an interactive part](#run-code-in-the-visitors-browser).
- **Text is only ever text.** What a visitor typed can't become HTML.

## Show something from the site

A widget can use what's published. This lists the three newest posts, with their cover pictures:

```tsx
import { definePlugin, Picture } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "newest",
  version: "1.0.0",
  description: "Lists the newest posts at the bottom of every page.",
  permissions: ["content:read:posts"],
  widgets: {
    list: {
      areas: ["footer", "*"],
      render: async ({ content }) => {
        const posts = await content.posts.find({
          sort: { publishedAt: -1 },
          limit: 3,
          fields: { title: true, cover: true },
        });
        return (
          <ul>
            {posts.map((post) => (
              <li key={post.id}>
                <Picture media={post.cover} alt="" />
                <a href={post.url ?? ""}>{post.title}</a>
              </li>
            ))}
          </ul>
        );
      },
    },
  },
});
```

To follow a link, such as from a post to its categories, use `await post.related("categories")`. It gives a list, without what isn't live. To find through one, use `query: { categories: { slug: "dinner" } }`. Both need permission to read the other kind too, such as `content:read:categories`.

- **Pictures** are the site's own. Give `<Picture>` the id from an image field as `media`, and ContentFlurry adds the address, size and alt text. Without a picture, nothing shows. A picture from another site never loads.
- **`fields`** keeps it fast: you get only those fields, not the whole text of each post.
- **Pages are saved** and drawn again when something published that you read changes. Drafts don't do that, so show only what's published.
- **Looks** are the theme's job. Give your widget a class, such as `cf-newest`, and say in your plugin's description how to style it.

The [Related posts](https://github.com/codingfriend1/contentflurry/tree/main/plugins/related-posts) plugin is a complete example.

## Work with content

`content` has every kind of content by its name, and one rule: **a verb on a kind acts on one item, and the same verb after `find` acts on everything that matches.**

```ts
const { posts } = content;

await posts.get(id);                                        // one, or null
await posts.get({ query: { slug: "soup" } });
await posts.create({ title: "Soup", slug: "soup" });        // a draft
await posts.update(id, { excerpt: "Warm" });                // only these fields
await posts.publish(id);
await posts.remove(id);                                     // to the trash, for 30 days

const newest = await posts.find({
  query: { categories: { slug: "dinner" }, publishedAt: { $gt: "2026-12-01" } },
  sort: { publishedAt: -1 },
  limit: 10,
  skip: 20,
  fields: { title: true, cover: true },
  with: { categories: true },
});

await posts.find({ query: { status: "draft" } }).publish(); // how many it published
await posts.find({ query: { categories: id } }).count();
```

An item has its fields on it: `post.title`, next to `id`, `type`, `slug`, `url`, `status` and `editedAt`. So a field of your own can't be called one of those, or `comments`, `insights`, `authors` or `related`.

- **`query`** takes the value of an indexed field, or a comparison: `$gt`, `$gte`, `$lt`, `$lte`, `$ne`, `$in` and `$exists`. For a field that links to other content, give an id, or what the linked item has to have.
- **`sort`** takes one indexed field: `1` is A to Z and oldest first, `-1` the other way around. Your own counts work too, such as `{ "insights.votes.hearts": -1 }` for the most hearts. With `readers:read`, so do `insights.reads`, `insights.views` and `insights.likes`.
- **`fields`** brings only those that are `true`. With only `false` ones, it's all but those: `{ body: false }`.
- **`with`** puts linked items in place of their ids, so `post.categories[0].name` works. It can go on: `with: { categories: { fields: { name: true } } }`. `with: { insights: true }` brings [what's counted](#see-whats-counted) about each, as `post.insights`.
- **`related`** follows a link from either side: `await post.related("categories")`, and `await category.related("posts", { limit: 5 })`.
- **Drafts** stay out, except in a kind without pages, which is never published. Ask with `drafts: true` or `query: { status: "draft" }`.
- **`update`, `publish` and `remove` after `find`** change every match or, when one can't be, none of them. They change 1,000 items at most, so give a `limit` when there can be more.

**In a code editor**, run `npx contentflurry types` in your site's folder. It writes `contentflurry-types.d.ts`, so the editor suggests and checks the fields of every kind of content on your site, with the ones you added in the admin. `contentflurry dev` keeps it up to date from then on.

**Comments** are found the same way. Each has `doc` (the page it's on), `replyTo`, `name`, `text`, `role` (`author`, `editor` or `team`, for someone who runs the site) and `publishedAt`, newest first:

```ts
await content.comments.find({ limit: 5, with: { doc: { fields: { title: true } } } });
await content.comments.find({ query: { doc: post.id, replyTo: { $exists: false } } });
await content.posts.find({ limit: 10, with: { comments: true } });
await post.related("comments");
```

A plugin needs `content:read:comments` for it, which `content:read:*` doesn't include. It only sees those that show, and only people can approve, answer or remove one.

Each needs its permission: `content:read:posts`, and `readDrafts`, `write`, `publish` or `delete`. `update` starts with what's written so far, so it needs `readDrafts` too. A widget and a check before publishing can only read.

## Bring a kind of content

Give a type a `route`, and it's content like posts are, under **Content** in the admin. Each item gets a page, and it's in search, the sitemap and the web API once it's published.

```ts
types: {
  recipe: type.collection({
    route: "/recipes/:slug",
    title: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ from: "title", unique: true, required: true }),
      excerpt: f.text({ multiline: true, label: "Summary" }),
      cover: f.media({ accept: ["image/*"] }),
      minutes: f.int({ min: 1, label: "Minutes it takes" }),
      body: f.richText(),
    },
  }),
},
```

- **The owner is told** before adding the plugin that it brings content with pages for everyone. They then choose who can work with it.
- **The theme draws the page**, with its layout for that type if it has one, and its ordinary page if not. The built-in themes show the title, the text and the widgets at `article.start` and `article.end`. So add what's special, such as the minutes, as a widget. Look at `doc?.type` first: your widget is asked about every page.
- **Use `excerpt` and `cover`** for a summary and a picture. Search results and link previews pick those up.
- **Decide before anyone uses it.** A type that stored things in private stays private, even if a later version gives it a `route`, since what's there may be about people. Use a new type instead. Taking a `route` away takes the pages down.
- **It can take over what the site has.** If the owner made a type with the same name, such as while importing from WordPress, yours takes it over with everything in it. Fields you don't have stay as the site's own. They're told before they approve it.
- **What people wrote outlives the plugin.** When it's removed, its content and pages stay.

### Without pages of their own

Some content is only shown on other pages, such as videos from another site or testimonials. Give the type `shown: true` instead of a `route`. It's under **Content** like the rest, and once an item is published, anyone can read it, also through the web API, and themes can show it with `content`. It has no address, and isn't in search or the sitemap.

```ts
types: {
  feed_video: type.collection({
    shown: true,
    title: "title",
    fields: { title: f.text({ required: true }), link: f.url(), at: f.datetime() },
  }),
},
```

A schedule can keep them up to date: `create` and `publish` add one, `update(id, { title })` changes one as a draft for `publish`, and `remove(id)` takes one away. The owner can bring it back from the trash for 30 days. As with a `route`, a type that stored things in private stays private.

## Choose where it starts

Themes share four places: `top` and `footer` on every page, and `article.start` and `article.end` on articles. A widget starts in the first of its `areas`, and the owner can move it under **Design → Plugin places**:

```ts
widgets: {
  related: { areas: ["article.end", "article.start", "content"], instead: true, render: /* … */ },
},
```

- **`areas`**: where it fits. Add `"*"` if it looks right anywhere. `content` is the text of a page, where someone puts the widget while writing. Without `areas` it fits anywhere, and shows only once someone places it.
- **`instead`**: show it in place of what the theme puts there itself, such as the theme's own list of posts. Without it, yours comes after.
- **`fresh`**: draw it again once it's this many seconds old, from 1 to 86400, for what changes by itself, such as "Open now". Pages are otherwise kept until your content changes. It can't be used with `instead`.
- **`answers`**: its forms change the widget, not the page. See [below](#let-visitors-press-something).
- **`label`**: what the owner calls it, for a plugin with more than one widget.

Keep a widget's name once people use your plugin: the owner's choice of place goes by it.

### Let the owner choose for each place

A plugin's `settings` are the same everywhere. With `options` on a widget, the owner chooses for each place it shows in, and can show it more than once: five posts with pictures at the end of an article, and ten without in the footer.

```tsx
widgets: {
  recent: {
    areas: ["footer", "*"],
    options: {
      count: f.number({ label: "How many posts", default: 5, min: 1, max: 20 }),
      showImages: f.boolean({ label: "Show their pictures", default: true }),
    },
    render: async ({ widget, content }) => {
      const posts = await content.posts.find({ sort: { publishedAt: -1 }, limit: widget.count });
      return (
        <ul>
          {posts.map((post) => (
            <li key={post.id}>
              {widget.showImages && <Picture media={post.cover} alt="" />}
              <a href={post.url ?? ""}>{post.title}</a>
            </li>
          ))}
        </ul>
      );
    },
  },
},
```

They use the same fields as `settings`, up to 10 of them, and each needs a `label`. `widget` has the owner's choices, or your defaults, beside `widget.area`. Put in the text of a page, a widget uses the defaults. Since it can be on one page twice, don't give what's in it an `id`.

In a test, give them with the widget: `await plugin.widget("recent", { options: { count: 2 } })`.

## Let visitors press something

A heart, a rating, or a question that leads to another one: give the widget `answers: true`, and say in `votes` and `polls` what's counted. A vote is given once, like a heart. A poll has choices. This one asks whether a post helped, and then why:

```tsx
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "helpful",
  version: "1.0.0",
  description: "Asks whether a post helped, and why.",
  votes: { helped: { label: "People it helped" } },
  polls: { why: { label: "What did you like?", choices: ["clear", "new"] } },
  widgets: {
    ask: {
      areas: ["article.end"],
      answers: true,
      render: async ({ doc, user, insights, actions }) => {
        if (!doc) return null;
        if (!(await user.voted(doc.id))) {
          const { votes } = await insights.get(doc.id);
          return (
            <form action={actions.answer} method="post">
              <button type="submit" name="helped" value="yes">This helped me</button>
              <span>{votes.helped} so far</span>
            </form>
          );
        }
        if (!(await user.polled(doc.id)))
          return (
            <form action={actions.answer} method="post">
              <p>Thanks! What did you like?</p>
              <button type="submit" name="why" value="clear">It was clear</button>
              <button type="submit" name="why" value="new">I learned something</button>
            </form>
          );
        return <p>Thank you!</p>;
      },
    },
  },
  actions: {
    answer: async ({ req, doc, user }) => {
      if (!doc) return;
      const { helped, why } = req.form();
      if (helped) await user.vote(doc.id);
      if (why) await user.poll(doc.id, why);
    },
  },
});
```

After a form is sent, the widget draws itself again for that visitor, and the rest of the page stays as it is. You write no script for this. Without scripts, the same form opens the answer as a page.

- **`user.vote(id)`** and **`user.poll(id, choice)`** count for the visitor who pressed something, and work only in an action. Answering again changes the answer. **`user.unvote(id)`** and **`user.unpoll(id)`** take it back.
- **`user.voted(id)`** says whether this visitor gave it, and **`user.polled(id)`** what they chose, or null. In a page everyone gets they're `false` and null, so keep it right for someone who hasn't pressed yet.
- **With more than one vote or poll**, name it last: `user.vote(doc.id, "hearts")`, `user.poll(doc.id, "clear", "why")`.
- **`insights.get(id)`** gives the totals: `votes.helped`, and `polls.why`, such as `{ clear: 9, new: 2 }`.
- **`label`** is what the owner reads when they approve it. Without one, it's the name.
- **`likes`** on a poll names the choices that say someone likes the item, as in `stars: { choices: ["1", "2", "3", "4", "5"], likes: ["4", "5"] }`. Those and every vote count as `insights.likes`, which lists can be in order of.
- **Only a poll's `choices` are stored**, so nothing a visitor types can end up there. The site never tells you who pressed, and can't tell itself: each page and question gets its own scrambled number.
- **`doc`** in an action is the page the form was on. The site works it out, so a visitor can't make one up.
- **An action can return** `{ show: <p>…</p> }` for the widget to say something once, such as the result of a quiz, or `{ message }` as in any form.
- **Others see new numbers** within 60 seconds. Set `fresh` to change that.
- **Give each button an `id`**, so someone using a keyboard stays where they were.
- **`user.isSignedIn`** says whether they're a member who signed in. It's null on a site without members.

The owner finds the totals on your plugin's **Settings** page, and can clear them there. A plugin can't: votes only change through whoever gave them.

## Keep counts, such as stock

Some numbers must never go wrong when two people act at once: what's left in stock, seats at an event, places in a class. Keep them in `counts`, by a name you choose and the id of what it's about. None goes below 0:

```ts
actions: {
  buy: ({ req, counts }) => {
    const left = counts.stock.add(req.form().id, -1);
    if (left === null) return { message: "Sorry, that just sold out." };
    // …hand over to payment
  },
},
```

- **`counts.stock.add(id, -1)`** returns what's left, or null when there's none, and then nothing changed. Two people can't both get the last one. `{ max: 20 }` after it is the most it may become, such as the places in a class.
- **`counts.add`** changes several, all or nothing, so a cart gets everything in it or nothing: `counts.add(cart.map((id) => ({ name: "stock", id, by: -1 })))`. It returns what each became, or null.
- **`counts.stock.set(id, 12)`** sets one, such as when the owner counts the shelf again.
- **`counts.stock.get(id)`** reads one, and `get(ids)` several by their ids, 0 for one never set. A page that shows them is cached like any other, so give the widget `fresh` if it should keep up.
- **Name** each count with lowercase letters, digits and dashes, except `add`. Ids are for things, not people.
- Counts are the plugin's own, need no permission, and stay if the plugin is removed and added again. `add` and `set` work in actions, webhooks, events and schedules, not while a page or a check waits.

## Keep small things for yourself

To remember something between calls, such as when you last asked a service, use `storage`. It needs no permission:

```ts
schedules: {
  sync: {
    every: "hour",
    run: async ({ storage, services, now }) => {
      const since = storage.get("last-sync") ?? "2026-01-01";
      await services.fetch("shop", `/v1/orders?since=${since}`);
      storage.set("last-sync", now);
    },
  },
},
```

- **`storage.get(key)`** gives back what you kept, or null. A widget that reads it is drawn again when it changes.
- **`storage.set(key, value)`** keeps anything that can be JSON, up to 100,000 characters for a key and 200 keys. `null` forgets it. It doesn't work while a page or a check waits.
- **Longer lists are content.** Give them a type in `types`, so the owner can see them and you can search them.
- **Nothing about a person goes here**, because it wouldn't go when they ask to be erased. Use [a type about people](#keep-things-about-people-such-as-orders), or [`user.set`](#keep-something-for-a-visitor-such-as-a-cart) for a visitor's cart.

## Send buyers to pay, and email them a receipt

A shop, a booking or a donation usually hands the visitor to a payment service's own page, and hears back through a [webhook](#hear-from-a-service). Say which pages of the service visitors may be sent to, and why you email people:

```ts
services: {
  cards: { host: "api.cards.example", why: "take payments", redirects: ["pay.cards.example"], signs: { style: "stripe" } },
},
emails: { what: "receipts for what you bought" },
actions: {
  buy: async ({ services }) => {
    const session = await services.fetch("cards", "/v1/sessions", { method: "POST" /* … */ });
    return { redirect: session.json().url }; // https://pay.cards.example/…
  },
},
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, email }) => {
      const order = req.json();
      await email({
        to: order.email,
        subject: "Your receipt",
        text: `Thank you. We've got your order ${order.id}.`,
      });
    },
  },
},
```

- **`redirect`** from an action can be a path on your site, or `https://` one of the hosts in a service's `redirects`. Anything else is ignored, so a link someone slips into a form can't send visitors elsewhere.
- **`email({ to, subject, text })`** sends plain text to one address that someone gave you or that the service sent. Core adds your site's name and address, and `emails.what` as the reason they got it. It returns false when email is off, after 100 in an hour from your plugin, or after 5 in an hour to one address. Once sent, only the address is kept, for counting.
- It works in actions, webhooks, events and schedules, not while a page or a check waits.

## Keep things about people, such as orders

An order, a booking or a donation is about one person. Say so on its type: the field with their email address, the other fields about them, which of those the law needs on the record, and how many days after the last change to keep their details:

```ts
types: {
  shop_order: type.collection({
    title: "number",
    fields: {
      number: f.text(),
      email: f.text(),
      name: f.text(),
      company: f.text(),
      total: f.money({ currency: "USD" }),
    },
    personal: { email: "email", fields: ["name", "company"], forTax: ["company"], days: 3650 },
  }),
},
actions: {
  checkout: async ({ req, user, content }) => {
    // A member who's signed in, or a guest who typed their address.
    const { number, email } = req.form();
    await content.shop_order.create({
      number,
      email: (user.me?.email ?? email).trim().toLowerCase(),
      total: 2500,
    });
  },
  orders: async ({ user, content }) => {
    if (!user.me) return { message: "Sign in to see your orders." };
    const orders = await content.shop_order.find({ query: { email: user.me.email } });
    return { message: `You have ${orders.length} orders.` };
  },
},
```

- **The owner approves it** in words: which details you keep, for how long, and what happens when the person is erased.
- **A person's data** has their items when they download it or the owner does it for them.
- **When they're erased**, or `days` after an item last changed, the personal fields come out of every version, and the rest stays: what was bought, when and for how much. Shops have to keep sales records, so the record itself isn't deleted.
- **`forTax`** fields, such as a business buyer's name on an invoice, stay until the law no longer needs the record, then go by themselves. The owner sets how long on the Privacy page, where a list of places brings each one's years and a link to its rule. List only what the law needs on the record: most shops need nothing about a person once they're erased.
- **`user.me`** is the member who's signed in and sent the form, or null, and only for a plugin with a `personal` type or [a kind of people](#find-people-and-keep-a-list-of-your-own). Orders from before they had an account are found by the same address, so a guest who signs up later sees theirs. Keep addresses in lowercase, as members' are, and the field is indexed for you.

## Put members in a group, such as Supporters

A group opens pages the owner keeps for it, such as letters for people who give each month. Name your groups, and put someone in one when a service says they paid:

```ts
groups: {
  supporters: { label: "Supporters", what: "people who give each month", join: "/give" },
},
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, groups }) => {
      const { type, email, paidUntil } = req.json();
      const supporters = groups.get("supporters");
      if (type === "renewed") await supporters.addMembers([{ email, until: paidUntil }]);
      if (type === "cancelled") await supporters.removeMembers([{ email }]);
    },
  },
},
```

- **By address**, so a guest who gives before they join is in the group once they do.
- **`until`** is an ISO date. Leave it out for someone who stays until you take them out. Add them again at each payment to move the end.
- **`join`** is the page that a signed-in member who isn't in the group gets a link to, when they open a page kept for it. Without it, they're told to ask whoever runs the site.
- **Who's in it**: `await supporters.hasMember({ email })` and `await supporters.findMembers({ limit: 50 })`.
- **Whoever sent the form** can go in or out without you learning who they are: `await user.joinGroup("supporters", { until })` and `await user.leaveGroup("supporters")`. Both are false when nobody is signed in.
- **Only your own groups.** The owner approves each in words, and you can't see or change the owner's or another plugin's. Elsewhere on the site yours has your plugin's name in front, such as `donations:supporters`.
- **Groups you can't name ahead**, such as one for each course, need `groups:create` in your `permissions`. Then use `await groups.create({ name: "autumn", label: "Autumn course" })`, `groups.update(name, { label })` and `groups.remove(name)`. One that a page is kept for can't be removed.
- Not in a widget. A check before publishing can only read.

## Find people, and keep a list of your own

`people` has everyone the site knows, by kind: `people.members` sign in on your public site, `people.staff` work on it, and `people.subscribers` get new posts by email. You can add kinds of your own, such as a shop's customers:

```ts
people: { customers: { label: "Customers", one: "Customer", days: 730 } },
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, people }) => {
      const { email, total } = req.json();
      const customer = await people.customers.create({ email });
      if (total > 500) await customer.joinGroups(["vip"]);
    },
  },
},
```

A kind is a list of addresses, and nothing more. `create` someone again each time you have to do with them, since they're forgotten `days` after the last time, or after two years if you don't say. The owner sees them under **Audience**, on a page with your `label`, and can erase anyone there. Keep what they bought in [a type about people](#keep-things-about-people-such-as-orders).

Find people as you find content, then do something for one of them or for all you found:

```ts
const sam = await people.customers.get({ query: { email: "sam@example.com" } });
const vips = await people.customers.find({ query: { group: "vip" }, limit: 50 });
const n = await people.members.find({ query: { banned: true } }).count();
await people.customers.find({ query: { group: "vip" } }).leaveGroups(["vip"]);
```

| What you can do | What it does |
|---|---|
| `.joinGroups(names, { until })`, `.leaveGroups(names)`, `.getGroups()` | Your own [groups](#put-members-in-a-group-such-as-supporters) |
| `.email({ subject, text })` | [Emails](#email-people) each of them, without telling you their addresses |
| `.ban()`, `.unban()` | Stops the member with that address from signing in and commenting. They're told by email |
| `.remove()` | Erases them: a member's account and everything about them, or someone of your kind with what your own types keep about them |
| `.unsubscribe()` | Takes them off the email list |
| `people.subscribers.create({ email })` | Sends them an email to confirm. They're on the list once they do |

- **Query** by `id`, `email` or `group`, and members by `banned`. `people.staff` has `id` and `role`, such as `owner`, and gives names and roles, never addresses.
- **Your own kinds need no permission**: the owner approves them with your plugin. For the site's people, ask for what you do: `people:read:members`, `people:read:staff`, `people:read:subscribers`, `people:create:subscribers`, `people:ban:members`, `people:remove:members` and `people:remove:subscribers`. The actions find people first, so for members you need `people:read:members` to put them in groups.
- **On someone you awaited**, `email` is their address. To email one person, leave out the first `await`: `await people.customers.get(id).email({ subject, text })`.
- **`.ban()`, `.unban()`, `.remove()` and `.unsubscribe()` need a `query`** after `find`, so a mistake is never about everyone. Staff can only be changed in the admin.
- **Let someone sign up themselves** with `await user.subscribe(form.email)`. Without an address, it's for the member who's signed in.
- Not in a widget. A check before publishing can only read.

## Email people

Say why people hear from you in `emails`, which the owner approves and every email ends with. Then there are four ways, all in plain text:

```ts
emails: { what: "you bought something in our shop" },
// in an action, a webhook, an event or a schedule
await user.email({ subject: "Your receipt", text });                   // whoever sent the form
await email({ to: order.email, subject: "Your receipt", text });       // someone who gave you their address
await people.customers.find({ query: { group: "vip" } }).email({ subject: "New mugs", text });
await people.staff.find({ query: { role: "owner" } }).email({ subject: "New order", text });
```

| Who | What you need | Good to know |
|---|---|---|
| Whoever sent the form, or an address you have | `emails` | 100 an hour, and 5 to one address. It says whether it's on its way |
| People of your own kind | `emails` | Up to 1,000 at a time, sent 100 an hour. Each has a link that stops them, and who pressed it is left out from then on. It says how many it's going to |
| Members | `emails` and `people:email:members` | The same. Banned members are left out |
| The owner | `people:email:owner` | Sent with the site's other notices, if the owner wants those from plugins |
| Anyone else on staff | `people:email:staff` | Only who added an address to their account |
| Subscribers | `people:email:subscribers` | `people.subscribers.find().email({ doc: doc.id })`. They signed up for new posts, so they get the site's own email about one that's live, and each only once |

Nothing is sent while the site's email is off. A check before publishing can't email anyone.

## Keep something for a visitor, such as a cart

A visitor who hasn't signed in can still have a cart, a half-finished booking or a saved choice. Say what you keep and for how long, and the owner approves it:

```tsx
remembers: { cart: { what: "what's in their cart", days: 30 } },
widgets: {
  cart: {
    areas: ["top", "*"],
    answers: true,
    render: ({ user }) => <p>{(user.get("cart") ?? []).length} in your cart</p>,
  },
},
actions: {
  add: ({ req, user }) => {
    user.set("cart", [...(user.get("cart") ?? []), req.form().id]);
  },
},
```

- **`user.set(name, value)`** keeps up to 10,000 characters as JSON for the visitor who pressed something, in an action. `null` forgets it. It goes `days` after it last changed, at most 90.
- **`user.get(name)`** gives it back, or null. A page everyone gets never knows who's looking, so it's null there. Show it in a widget that `answers`.
- The site finds it by the same random number in the visitor's browser as their votes, scrambled for each plugin and name, so nobody can tell that two belong to the same person. Keep ids and amounts, never a name or an address: ask for those when they check out, and keep them with the order.
- It isn't in backups, and the privacy notice says it's kept.

## Run code in the visitor's browser

Buttons that count and questions that follow each other need no code in the browser: [let visitors press something](#let-visitors-press-something). For a calculator, a game or a list people can sort, add an interactive part. Put it in your plugin's `interactive` folder, with a [Preact](https://preactjs.com/guide/v10/hooks) component as its default export:

```tsx
// interactive/tip.tsx
import { useState } from "preact/hooks";

export default function Tip({ rate }: { rate: number }) {
  const [bill, setBill] = useState(20);
  return (
    <label>
      Your bill
      <input type="number" value={bill} onInput={(e) => setBill(Number(e.currentTarget.value))} />
      Tip: {((bill * rate) / 100).toFixed(2)}
    </label>
  );
}
```

Then show it in a widget:

```tsx
import { definePlugin, Interactive } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "tip",
  version: "1.0.0",
  description: "Adds a tip calculator you can put in a text.",
  widgets: {
    calculator: {
      areas: ["content"],
      render: () => (
        <Interactive part="tip" title="Tip calculator" height={80} props={{ rate: 15 }}>
          <p>At 15%, the tip on 20 is 3.</p>
        </Interactive>
      ),
    },
  },
});
```

- **`part`** is the name of its file.
- **`title`** says what it is to people using a screen reader.
- **`props`** is all it knows. Read what it needs in your widget and pass it on. Anyone can read it, like the rest of the page.
- **`height`** is about how tall it starts. It then grows and shrinks with its content.
- **What's inside it** shows to visitors without JavaScript.

It runs in a locked frame of its own, with the theme's styles. It can't see or change the page around it, read cookies, call your plugin, keep anything after the visitor leaves, or load from other websites. Links in it open in the page, and like any link, one can carry what was typed to where it goes. The admin is at the same address as the site, so without the frame a plugin's script could do anything the signed-in owner can.

Before they approve it, the owner reads that your plugin runs code in visitors' browsers, and what that code can see.

## Explain words in the text

A plugin can give words in the text a note, such as what a term means. `find` gets the text of the page, in parts, and returns the words and what their note says:

```ts
import { definePlugin } from "@contentflurry/plugin-sdk";

const terms: Record<string, string> = {
  roux: "Flour and butter, cooked together to thicken a sauce.",
};

export default definePlugin({
  name: "terms",
  version: "1.0.0",
  description: "Explains cooking terms when someone presses them.",
  permissions: ["content:read:posts"],
  notes: {
    find: ({ texts }) => ({
      notes: Object.entries(terms)
        .filter(([term]) => texts.some((text) => text.includes(term)))
        .map(([term, text]) => ({ find: term, title: term, text })),
    }),
  },
});
```

- **`find`** is the words exactly as they are in the text. Every place they're in opens the same note, but not in the middle of a longer word.
- **The note** has a `text`, and can have a `title` and a `link: { href, text }`. It's plain text. The browser opens it without a script, and the theme decides how it looks.
- **You get only what you may read**, so ask for `content:read:<type>`, or `content:read:*` for all of it. The text of a draft comes only with `content:readDrafts`.
- **Headings, links, code and HTML blocks** are left out, and never get a note.
- **What you don't have yet**, return as `missing`, in words of your own. Add a second function, `prepare`. It gets them a few seconds later, ten at a time, as `missing`, and can use [`services.fetch`](#contact-an-outside-service). Store what you find, and the page is drawn again with it.

With a dictionary your plugin contacts as `dictionary`, and a type of its own called `terms_word`, that looks like this:

```ts
notes: {
  find: async ({ texts, content }) => {
    const notes: FoundNotes["notes"] = [];
    const missing: string[] = [];
    for (const term of ["roux", "braise"]) {
      if (!texts.some((text) => text.includes(term))) continue;
      const word = await content.terms_word.get({ query: { slug: term } });
      if (word) notes.push({ find: term, title: term, text: word.meaning });
      else missing.push(term);
    }
    return { notes, missing };
  },
  prepare: async ({ missing, services, content }) => {
    for (const term of missing) {
      const answer = await services.fetch("dictionary", `/words/${term}`);
      if (!answer.ok) throw new Error(`The dictionary answered ${answer.status}.`);
      const { meaning } = answer.json();
      const word = await content.terms_word.create({ title: term, slug: term, meaning });
      await content.terms_word.publish(word.id);
    }
  },
},
```

## Let the owner change things

Describe each setting with a [field](/guides/content-types#field-kinds), the same way as in a content type, with a `label`. ContentFlurry draws the form under **Plugins**, checks what's typed and hands your plugin the result as `options`:

```tsx
import { definePlugin, f } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "hello",
  version: "1.0.0",
  description: "Says hello at the bottom of every page.",
  settings: {
    greeting: f.text({ label: "Greeting", default: "Hello!", required: true }),
    big: f.boolean({ label: "Show it large", default: false }),
  },
  widgets: {
    hello: {
      areas: ["footer", "*"],
      render: ({ options }) =>
        options.big ? <h2>{options.greeting}</h2> : <p>{options.greeting}</p>,
    },
  },
});
```

| Setting | What the owner gets |
|---|---|
| `f.text` | A line of text. `multiline` makes the box larger, `maxLength` limits it, and `required` means it can't be empty |
| `f.number`, `f.int` | A number, with `min`, `max` and `step` |
| `f.money` | An amount in a currency, such as `f.money({ currency: "USD", label: "Suggested gift", default: 2500 })`. You get cents: `2500` is $25. `money(2500, "USD")` writes it for people |
| `f.boolean` | A switch |
| `f.choice` | One of a few, such as `f.choice({ left: "Left", right: "Right" }, { label: "Side" })`, or any number with `many: true` |
| `f.media` | An image from the library. You get its id |

A setting always has a value: what the owner chose or your `default`. Without one, text is empty, a switch is off, a number is the smallest allowed and a choice is the first. Only what the owner changed is stored. If a new version of your plugin has a better default, everyone who kept the old one gets it. Don't use a setting for a password or key: everyone who manages the site can read it.

## Add a page to the admin

A plugin can have pages of its own in the admin, such as one with charts of what it counted. Name each in `admin`, and its `render` says what's on it. The admin draws the charts as pictures, with their numbers in a table beside them for screen readers:

```tsx
import { Chart, definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "tally",
  version: "1.0.0",
  description: "Shows how many posts you publish.",
  permissions: ["content:read:posts"],
  admin: {
    counts: {
      title: "Counts",
      render: async ({ req, content }) => {
        const featured = req.query("only") === "featured";
        const all = await content.posts.find({ limit: 200 });
        const posts = all.filter((post) => !featured || post.featured);
        const years = posts.map((post) => String(post.publishedAt).slice(0, 4));
        return (
          <section>
            {featured ? <a href="?">All posts</a> : <a href="?only=featured">Only featured posts</a>}
            <Chart.Stats>
              <Chart.Stat label="Posts" value={posts.length} />
            </Chart.Stats>
            <Chart.Bars
              label="Posts each year"
              bars={[...new Set(years)].map((name) => ({
                name,
                value: years.filter((y) => y === name).length,
              }))}
            />
          </section>
        );
      },
    },
  },
});
```

- **It's in the menu** for whoever's role lets them see plugins, at `/admin/plugins/<plugin>/pages/<name>`. The Owner and Managers can. To show it to editors too, tick **open plugins' own pages** for their role under **Staff → Roles**. That doesn't let them change plugins. A page shows what your plugin may read, even to someone who can't open that themselves, so show only what its readers should see. If your plugin asks for `readers:read`, its pages are for the Owner and Managers only.
- **A link that starts with `?`** goes to the same page, and your page gets what's after it with `req.query("only")`. Use it for choices such as a range of dates. Anyone who opens the page can type it, so check it.
- **Charts**: `Chart.Line` for values over time, `Chart.Bars` to compare amounts, `Chart.Split` for the parts of one whole as one coloured bar, and `Chart.Stat` for one number with the change since before, a short `note` and a small line of how it went. Put several `Chart.Stat` in `Chart.Stats` to show them in a row. `Chart.Meter` is a short bar for a number in a table, and `Chart.Split` with `compact` fits in one too. On pages of the site, charts show nothing.
- **Layout**: `<Layout.Card title="…" more={…}>` is a card with a title and a link for more, and `<Layout.Columns>` puts cards side by side on wide screens. `<Layout.Choices label="…" choices={[{ label, href, current }]} />` is a row of links where one is chosen, such as a range of days. `<Layout.Table columns={…} rows={…} />` draws a table whose number columns, written `{ label, numbers: true }`, line up on the right and show 12345 as 12,345.
- **Only show things there.** The page is drawn each time someone opens it, so don't create or change anything there. Like a page of the site, it can't wait for an outside service.
- **Nothing of yours runs in the admin.** An [interactive part](#run-code-in-the-visitors-browser) shows only what it has for browsers without scripts.
- **Think about who sees it.** Your plugin reads with its own permissions, so the page can show people more than their role lets them open.

## See what's counted

Every number about an item is in one place, `insights`: how often it was viewed and read, votes, poll answers, and any tally a plugin keeps.

```ts
await insights.get(doc.id);
// { views: 3400, reads: 2100, likes: 48, shares: 12, votes: { hearts: 48 }, polls: { helped: { clear: 9 } } }
```

- **Your own need no permission.** Views, reads, likes and what other plugins count need `readers:read`, and aren't there without it. Another plugin's have its name in front: `votes["reactions:hearts"]`.
- **A view** counts once the owner turns that on under **Readers**, after 30 seconds of someone really being there. It's a read when they got most of the way down, in at least a third of the time the text takes to read.
- **Several items together:** `insights.get({ query: { type: "posts" } })`. `query` takes what `content.posts.find` does, beside the `type`. For each on its own, use `content.posts.find({ query }).insights()`.
- **What has the most:** `insights.find({ sort: { "votes.hearts": -1 }, limit: 10 })` lists the pages everyone can open, with their `title`, `url` and totals.
- **In a widget**, everything but your own is as of the last ten minutes, and so is the order of a list.
- **Only ever totals.** The site never knows who read or pressed what, so there's no count of different or returning visitors.

### Keep a tally

To count something yourself, such as how often a post was shared, name it in `insights`:

```ts
insights: { shares: {} },
actions: {
  share: async ({ doc, insights }) => {
    if (doc) await insights.add(doc.id, "shares");
  },
},
```

`insights.add(doc.id, "shares", 5)` adds more at once, and `insights.subtract` takes away, never below 0. Both return the new total. Only your own tallies can change: views, reads and votes can't be added to. They don't work while a page or a check waits.

### Chart how often pages are read

With `readers:read`, ask about some days, at most 400 of them. Leave out `by` for one set of totals, with `insights.get`:

```tsx
const month = { from: "2026-11-17", to: "2026-12-16" };
const total = await insights.get(month);
const days = await insights.find({ ...month, query: { type: "posts" }, by: "day" });
return (
  <Chart.Line
    label="Views and reads"
    x={days.map((d) => d.day)}
    series={[
      { name: "Views", values: days.map((d) => d.views) },
      { name: "Reads", values: days.map((d) => d.reads) },
    ]}
  />
);
```

- **A row** has what it's about under the name of `by`, such as `row.day`, then `views`, `reads`, and on average how many `seconds` they stayed and how far down they got (`depth`, 0 to 100). With `by: "day"` and `by: "page"` it has tallies too. Votes and polls have no date, so nobody can guess whose they are.
- **`by`**: `day`, `page` (with `title`, `url` and the item's `id`), `source` (`search`, `social`, `ai`, `email`, `referral`, `internal` or `direct`), `site` (such as Google), `campaign`, `device` (`phone`, `tablet` or `computer`), `cameFrom` (the page of your site before), `depthRange`, `timeRange` (minutes: `0-1`, `1-3`, `3-10`, `10+`) and `leftOut` (robots, or too many from one place, as `views`).
- **Narrow it** with `query`, such as `{ id: doc.id }` for one item, `cameFrom` for what people read after a page, and `source`. You get every day there is, and the first 50 rows of anything else unless you give a `limit`.
- **Days come in order, with the days nobody came left out**, so fill those in for a chart. Days are by the site's clock, where today is `today`, and are kept for 400 days.
- **A page that isn't open to everyone** goes by its address instead of its title, and has no `id`.
- **Not in a widget**, which would be out of date after every reader.

## Check before publishing

A plugin can warn about something before it goes live. Return what's wrong, as text or a list, or nothing when it's fine:

```ts
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "cover-rule",
  version: "1.0.0",
  description: "Makes sure every post has a cover picture.",
  before: {
    "publish:posts": ({ doc }) => {
      if (!doc?.cover) return "Add a cover picture.";
    },
  },
});
```

It's a warning, so it never stops anyone. Only the site's [own rules](/guides/writing-and-publishing#make-it-a-rule) do that, and the owner chooses those.

Use a type such as `posts`, or `*` for everything with its own page. `doc` is the item as it will be. Its `status` is `published` when an earlier version is live already, and `content.posts.get(doc.id)` gives that one.

- **People see your words** while they write, beside the other checks. If they publish, they read them first and choose **Fix it** or **Publish anyway**. Say what to do, not only what's wrong.
- **On a schedule, or through Claude or the API**, it's published and your warning goes in the activity log. For a scheduled post, the owner also sees it on **Home**.
- **If your function throws or takes over a second**, it's published too, and the owner sees that the check didn't work.
- **A check can only read.** `get` and `find` work as usual, so you can make sure another page is live first. Creating, publishing and sending don't. To do something afterwards, [react to it](#react-to-what-happens).

## Suggest rules for publishing

A check only warns. If something really has to be right, suggest a rule with `suggests`. It's data, not code: when everything in `when` is so, everything in `must` has to be. `must` can also name a ready-made check, such as `{ check: "pictures" }` for pictures with a description.

```ts
suggests: {
  "review-rating": {
    type: "posts",
    when: [{ field: "featured", op: "is", value: true }],
    must: [{ field: "excerpt", op: "shorter", value: 160 }],
  },
  // Leave out `value` for what only the owner knows, such as which category.
  topic: { type: "posts", must: [{ field: "categories", op: "oneOf" }] },
},
```

The owner reads each one in ContentFlurry's words, changes it if they like, and turns it on. From then on it's their rule, and it stays if they remove your plugin. A rule about content their site doesn't have isn't offered.

| `op` | For |
|---|---|
| `filled`, `empty` | Any field |
| `is`, `oneOf` | Text, choices, numbers, yes or no |
| `more`, `less` | Numbers |
| `before`, `after` | Dates |
| `from`, `upTo`, `between` | Numbers and dates, with the ends included |
| `shorter`, `longer` | The letters in a text |
| `contains`, `lacks`, `starts`, `ends`, `looks` | Text. In `looks`, `#` is a digit, `@` a letter and `*` anything |
| `atLeast`, `atMost` | How many are chosen, in a field that takes several |

- **Another field:** give `than: "startDate"` in place of `value`, to compare two dates or numbers of the same item.
- **A related item:** `field: "parent.excerpt"` looks at the parent page the item points to. It goes one step, and only through a field that takes one item.
- **Either:** add `any: true` when one of `must` is enough.

## React to what happens

`events` says what to do when something happens on the site. This plugin emails you each time a post goes live:

```ts
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "announcer",
  version: "1.0.0",
  description: "Emails you when a post goes live.",
  permissions: ["content:read:posts", "people:email:owner"],
  events: {
    "posts.published": async ({ doc, people }) => {
      const owners = people.staff.find({ query: { role: "owner" } });
      await owners.email({ subject: "A post is live", text: `${doc?.title} is at ${doc?.url}` });
    },
  },
});
```

| Event | When |
|---|---|
| `<type>.published` | Something goes live, the first time or again |
| `<type>.updated` | New changes to something live are published |
| `<type>.unpublished` | It's taken off the site |
| `<type>.trashed` | It moves to the trash, live or not |
| `media.added` | An image is added |

The type is one such as `posts` or `pages`. `*.published` is all of them.

- **For a full link**, put `siteUrl` before `doc.url`. It's null while the owner hasn't set the site's address.
- **`doc` is the item as it is now**, with its fields if you ask for `content:read:<type>`. Without that, or once it's off the site, the plugin hears which item it was, not what it says: `doc` has its `id`, `type` and `status`. `event.name` says what happened. Pages only members can open, and what other plugins collect, are never mentioned.
- **It runs a few seconds later.** A plugin can't stop or change what happened, so a broken one never keeps anyone from publishing.
- **It doesn't hear about its own changes.** When plugins set each other off, the chain stops after five steps.

## Work with other plugins

A plugin can announce its own events, and others can react to them. Say what each event has in `sends`, then call `events.send`:

```ts
export default definePlugin({
  name: "shop",
  // …
  sends: {
    "order-paid": {
      when: "an order is paid",
      data: { email: "the buyer's email address", total: "what they paid" },
    },
  },
  actions: {
    paid: async ({ req, events }) => {
      await events.send("order-paid", { email: req.form().email, total: 25 });
      return { message: "Thank you!" };
    },
  },
});
```

Another plugin hears it under your plugin's name:

```ts
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "receipts",
  // …
  events: {
    "shop:order-paid": ({ event, log }) => {
      log(`Paid: ${event.data.total}`);
    },
  },
});
```

- **The owner approves both sides**, in your words: "Tell your other plugins when an order is paid, with the buyer's email address and what they paid".
- **You can only send what `sends` lists.** Adding something to it asks the owner again.
- **Nobody has to be listening.** Your plugin carries on either way, and isn't told who hears it. If the other plugin isn't on the site, yours hears nothing.
- **Check what you receive**, the same as a form. A visitor may have typed it.
- One call can send 20 events at most, of 10,000 characters each.

## Run on a schedule

```ts
schedules: {
  morning: { every: "day", at: "08:00", run: sendDigest },
  tidy: { every: "hour", run: tidyUp },
  report: { every: "week", on: "monday", at: "09:30", run: sendReport },
},
```

`run` is a function like any other. Times are 24-hour, in the time zone under **Settings**. If the site was off at that time, it runs once when it's back.

## Contact an outside service

List each service in `services`, then use `services.fetch` with its name and a path.

```ts
services: {
  mailer: {
    host: "api.example.com",
    why: "add people who sign up to your mailing list",
    key: { label: "API key", url: "https://example.com/account/keys" },
  },
},
actions: {
  join: async ({ req, content, services, log }) => {
    const { email } = req.form();
    await content.signup_person.create({ email });
    try {
      const answer = await services.fetch("mailer", "/v1/people", {
        method: "POST",
        body: { email },
      });
      if (!answer.ok) log(`mailer answered ${answer.status}`);
    } catch {
      log("mailer didn't answer");
    }
    return { message: "Thank you!" };
  },
},
```

- **The address is exact.** There are no wildcards. Leave `host` out when it's different for each owner, and use `help` to say where they find it. They fill it in under the plugin's **Settings**.
- **Say when it's `optional`.** The site reminds the owner of what a plugin still needs. With `optional: true` it doesn't, so use that when your plugin is useful without the service. `services.connected("mailer")` tells you if they filled it in, on your admin pages and in actions, events and schedules.
- **You never see the key.** The owner types it in, and the site adds it to each request. It goes in `Authorization` after `Bearer `, unless you set `header` and `prefix`. For Google, see below.
- **The owner approves where it goes and what could go there.** "It could send there" lists everything your plugin can read, so ask for as little as you can. If that list or an address changes, it has to be approved again.
- **`body`** is sent as JSON, or as it is when it's text. Use `form` for services that want form fields.
- **The answer** has `status`, `ok`, `headers`, `text()` and `json()`. Redirects aren't followed. `services.fetch` throws when there's no answer, so store what matters before you call it.
- **It works in actions, webhooks, events and schedules.** Pages and checks before publishing never wait for another service. Fetch on a schedule, store the result, and show that.
- **Keep a picture of your own** with `await media.create({ from: "pictures", path, alt })`, where `from` is one of your services, such as a video's picture, so pages don't send visitors to another site for it. It needs `media:write`, adds the image to the media library, and answers with `image.id` to put in a `media` field. The same picture saved again is the same image. To check for a new one cheaply, send `If-None-Match` with the `etag` header from last time: an unchanged one answers 304 and `image` is null. An image can be 10 MB.

A request can take 10 seconds, and one call can make 10 of them and wait 30 seconds in all. An answer can be 1 MB. A plugin can make 500 requests an hour.

### Sign in to Google

Google's APIs want a token that you get by signing in, not a key. Set `account` with the scopes you need, and the owner pastes a service account's key file instead of a key:

```ts
services: {
  google: {
    host: "searchconsole.googleapis.com",
    why: "show how people find the site in Google",
    key: {
      label: "Service account key (JSON)",
      url: "https://console.cloud.google.com/iam-admin/serviceaccounts",
      account: { scopes: ["https://www.googleapis.com/auth/webmasters.readonly"] },
    },
  },
},
```

The site keeps only the account's email and private key, locked like any other key. Before a request, it signs in at `oauth2.googleapis.com` and adds the token it gets, which it keeps in memory until a minute before it runs out. That sign-in counts as a request. Your plugin never sees the file, the private key or the token. `host` has to end in `.googleapis.com`, so a token never goes to anyone else. The owner approves the scopes along with the address, and changing them asks again.

For the owner, it takes five steps:

1. [Make a project](https://console.cloud.google.com/projectcreate) in Google Cloud, or pick one you have.
2. Turn on the API for it, such as [the Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com).
3. [Make a service account](https://console.cloud.google.com/iam-admin/serviceaccounts/create). It needs no roles.
4. Open it in [Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), choose **Keys**, then **Add key**, **Create new key** and **JSON**. Paste the whole file into the plugin's **Settings**.
5. Let the account in where the data is. For Search Console, open [Users and permissions](https://search.google.com/search-console/users), choose **Add user**, and give the account's email **Restricted** access.

If Google says that creating keys isn't allowed, your project is in an organization that blocks it, which is how new organizations start. Someone who manages the organization can turn off the `iam.disableServiceAccountKeyCreation` and `iam.managed.disableServiceAccountKeyCreation` rules for this one project in [Organization policies](https://console.cloud.google.com/iam-admin/orgpolicies); [Google explains it here](https://docs.cloud.google.com/organization-policy/manage-baseline-constraints). Or make the project with a personal Google account that isn't in an organization.

### Hear from a service

Payment, booking and form services tell you when something happens, such as a payment going through. List each in `webhooks`, with which of your `services` sends it and what to do:

```ts
services: {
  cards: {
    host: "api.stripe.com",
    why: "take payments",
    key: { label: "Secret key", url: "https://dashboard.stripe.com/apikeys" },
    signs: { style: "stripe", url: "https://dashboard.stripe.com/webhooks" },
  },
},
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, content }) => {
      const message = req.json();
      if (message?.type !== "checkout.session.completed") return;
      const payment = message.data.object.id;
      // A service may send the same message twice.
      if (await content.shop_order.get({ query: { payment } })) return;
      await content.shop_order.create({ payment });
    },
  },
},
```

- **The address** is `/_hook/<plugin>/<name>` on the site. The owner sees it under the plugin's **Settings**, with a button to copy it, and pastes it into the service.
- **`signs`** means the service signs what it sends, with a secret the owner types in beside the key. The site checks each message and answers 401 to anything else, so yours only gets what the service sent, and never sees the secret. `stripe` checks a `Stripe-Signature` header and refuses one more than 5 minutes old. `hmac` checks an HMAC-SHA256 of the body in the `header` you name, after its `prefix`, written in `hex` or `base64`, which is how GitHub, Shopify and many others sign.
- **Without `signs`**, anyone could send there, and `req.signed` is false. Ask the service with `services.fetch` whether it's so before you act on it.
- **Your function** reads it with `req.text()`, exactly as sent, or `req.json()`, and `req.header(name)`. It answers 200 unless you return `{ status }` with a 4xx or 5xx status. When it throws, the site answers 500, and most services try again later.
- A message can be 512 KB, and a plugin can get 120 a minute. In a test, `plugin.webhook("paid", { ... })` sends one as signed.

## When one of these fails

It's tried again after 1 minute, 5 minutes and 30 minutes. If that doesn't help, the owner sees what went wrong on **Home** and under **Plugins**, where they can try again. The plugin stays on.

A try can fail halfway, so the next one may repeat what already worked. `event.id` stays the same each time. Store it with what you make if doing something twice would matter.

## Test it

```bash
npx contentflurry plugin test
```

This loads each of your plugins the way a site does, says what it asks to do, and runs its tests. To test just one, add its name: `npx contentflurry plugin test guestbook`.

A test file sits next to `plugin.tsx` and ends in `.test.ts`. `test` and `assert` are Node.js's own test tools, and `testPlugin` runs the plugin in the real sandbox on a small site in memory. Nothing is saved or sent.

```ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("keeps a message", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  await plugin.action("sign", { message: "Hello" });
  assert.deepEqual(plugin.stored("guestbook_entry"), [{ message: "Hello" }]);
});
```

- **`widget(name, { page })`**: the HTML of a widget, on the page at that address, or of an item you added. `name` draws it for a visitor of that name.
- **`action(name, form)`**: sends a form to one of its actions and returns the answer.
- **`webhook(name, body)`**: sends a webhook as its service would, signed.
- **`call(function, given)`**: calls any function by where it is, with what it needs to know: `plugin.call("notes/find", { texts: ["Start with a roux."] })`.
- **`add(type, data)`**: puts a published item on the site, such as a post, for the plugin to find.
- **`happen(event, item)`**: tells the plugin something happened. `add` returns the item to pass on: `plugin.happen("posts.published", plugin.add("posts", { title: "Hi" }))`.
- **`check(type, data)`**: asks the plugin about something before it's published, and returns what it warns about.
- **`sent()`**: what the plugin told other plugins.
- **`requests()`**: what it asked outside services. Nothing really goes out.
- **`run(schedule)`**: runs one of its schedules now.
- **`stored(type)`**: what the plugin stored.
- **`emails()`**: what it sent the owner.
- **`views(...views)`**: counts views for `insights`, such as `plugin.views({ day: "2026-12-01", documentId: post.id, depth: 90 })`, and works out again what a widget shows. What you leave out is a phone opening `/` directly for a minute.
- **`adminPage(name, query)`**: the HTML of one of its admin pages.

`testPlugin` takes options too: `approved` for the permissions the owner approved (all of them if you leave it out), `settings` for what the owner chose, `types` for content types of the site, `answer` for what outside services answer, `connected` for which of them the owner filled in (all of them if you leave it out), `now` for the time the plugin sees, and `siteUrl` for the site's address.

## Approving a plugin

A new plugin waits under **Plugins** until the owner approves it. The page lists in plain words what it may do, what it reacts to and how often it runs by itself. If a new version asks for more, it waits for approval again. A plugin whose forms or widgets fail three times in a row is turned off, and that's in the activity log. With `npx contentflurry dev` it stays on, so you can keep trying.

## Share it on npm

Once your plugin is on npm, anyone can add it to their site by its name.

1. Open `package.json` in your plugin's folder. `contentflurry new plugin` makes one. Check these:
   - **`name`**: what people type to add it. Starting it with `contentflurry-plugin-` makes it easy to recognize.
   - **`version`**: the same as `version` in your plugin, such as `1.0.0`. `npx contentflurry plugin test` tells you when they differ.
   - **`keywords`**: keep `contentflurry-plugin`, so people find it.
   - **`license`** and **`repository`**: people see these before they add it.
   - **`releases`**: what changed in each version, newest first. Owners read it before they update.
2. [Make an npm account](https://www.npmjs.com/signup) if you don't have one, and run `npm login`.
3. In your plugin's folder, run `npm publish`. Everything in the folder becomes public, so check that nothing private is in it. `npm publish --dry-run` lists the files without publishing.

For a new version, raise both version numbers, add to `releases` and publish again. Sites don't update by themselves. Each owner sees what's new and decides.

A site takes only the `.ts`, `.tsx` and `.js` files in your package, with `plugin.tsx` or `plugin.ts` at the top. It never installs other packages yours depends on, so a plugin can import its own files and the plugin SDK only, and Preact in interactive parts. It can have 50 of those files at most, and 256 KB in all.

## Limits

Each call gets a fresh sandbox, one second and 32 MB by default, and no file access. It can contact only the services the owner approved. A slow or broken plugin can never stop the site from saving, publishing or serving pages.

## Start from one like yours

The plugins that [come with ContentFlurry](/guides/plugins) each show one way to build. Copy the folder of the one nearest to your idea.

| To build | Look at |
|---|---|
| A widget that shows your content | [Related posts](https://github.com/codingfriend1/contentflurry/tree/main/plugins/related-posts) |
| Buttons visitors press, and counting them | [Reactions](https://github.com/codingfriend1/contentflurry/tree/main/plugins/reactions) |
| A form, and a list of what people send | [Contact form](https://github.com/codingfriend1/contentflurry/tree/main/plugins/contact) |
| A form that hands what people type to a service, without keeping it | [Mailchimp](https://github.com/codingfriend1/contentflurry/tree/main/plugins/mailchimp) |
| Something that reacts when content goes live, and contacts a service | [Mailchimp](https://github.com/codingfriend1/contentflurry/tree/main/plugins/mailchimp) |
| Something that runs by itself, every hour or day | [Insights](https://github.com/codingfriend1/contentflurry/tree/main/plugins/insights) |
