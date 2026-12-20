---
title: Build a theme
section: Build
order: 22
summary: Layouts in JSX, data from the site, and a sandbox that keeps visitors safe.
---
A theme decides how your site looks. It's a folder of TSX files (JSX with TypeScript), written like React components, plus a stylesheet. You can change a theme that comes with ContentFlurry one part at a time, or write all of your own.

## Change a part of a theme

In your site's folder, pick the theme to start from, `starter` or `editorial`:

```bash
npx contentflurry new theme starter
```

That makes a `theme` folder with two small files, and your site looks just as it did. Everything that isn't in your folder still comes from Starter, so it keeps getting better as ContentFlurry does.

- **`styles.css`** is for your own styles. They come after Starter's, so yours win.
- **`theme.json`** says `"extends": "starter"`. Settings, blocks and places you add here join Starter's. One with the same name takes its place, and `null` takes one away.

While `npx contentflurry dev` runs, each save shows when you reload the page. If something is wrong, the terminal says what, and your site keeps showing the last version that worked.

### Change how a part is built

List Starter's files, then take a copy of the one you want to change:

```bash
npx contentflurry theme copy
```

```bash
npx contentflurry theme copy components/Shell.tsx
```

Your copy takes the place of Starter's, wherever it's used. Starter's own improvements to that file don't reach it, so copy as few as you can.

Often you only want to put something around a part. Then import the one you replace, as `.original`, and it stays up to date:

```tsx
// theme/components/Shell.tsx
import type { DocumentProps } from "@contentflurry/theme-sdk";
import { Shell as Original } from "./Shell.original.tsx";

export function Shell(props: DocumentProps) {
  return <Original {...props} title={`${props.title} | Est. 1987`} />;
}
```

## Write all of it

For a theme that shares nothing with another, or one for other people, start from a whole copy:

```bash
cp -r node_modules/contentflurry/node_modules/@contentflurry/theme-starter theme
```

Then set `theme: "./theme"` in your site's settings file. In a clone of the repository, the themes are in `themes/`.

## Check your theme

```bash
npx contentflurry theme test
```

It draws every kind of page your site can have, on a site of its own with sample content: one item with everything filled in, and one with as little as possible. It says which pages fail, and finds what's easy to miss:

- pictures, links, buttons and fields a screen reader can't name, and headings that skip a level
- colors that start out too faint to read
- files your site wouldn't use, and places or comments the theme doesn't show

Your own content isn't touched.

## The entry file

`theme/index.tsx` names a document shell and a layout for each kind of page:

```tsx
import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Article, Home, NotFound, Page } from "./layouts/index.tsx";

export default defineTheme({
  Document: Shell,
  layouts: { home: Home, posts: Article, pages: Page, notFound: NotFound },
});
```

### A layout for each type

A layout has the name of the content type it's for: `posts`, `pages`, or one of the site's own, such as `books`. There's also `home`, `notFound`, and three you can leave out:

- `default` is for types without a layout. One made in the admin uses `posts` first, since it has the same fields to start with.
- `list` is for a page such as `/books`, which lists everything of a type. `doc.title` is "Books", `doc.listOf` is `books`, and `await doc.related("items", { limit: 20 })` gives the books, newest first. Without it, the page is a plain list of links in your `pages` or `default` layout. It's also for the page of something that posts link to, if its type was made in the admin, such as `/genres/crime`. Then `doc` is the genre with its own fields, and `items` are its posts. Without it, the page looks like a post.
- `search` is for the search page.

A `search` layout gets `search`: the visitor's `query` and the `results`. If `close` is true, no page had every word and these are the nearest, so say that. If `more` has an address, link to it with "Show more", and give the results the ids `result-1`, `result-2` and so on, so the page opens at the first new one. The themes that come with ContentFlurry show how.

`user.isSignedIn` is `true` or `false` on a site with [members](/guides/members), and `null` on one without. Use it to link to `/account` as "Sign in" or "Your account". It never says who the member is. You don't have to hide pages for members yourself: `content` leaves them out for guests.

## A layout

A layout is a function that gets one object and gives back the page. Take what you need from it:

```tsx
import { formatDate, type LayoutProps, RichText } from "@contentflurry/theme-sdk";

export async function Article({ doc, media }: LayoutProps) {
  if (!doc) return null;
  const cover = media.get(doc.cover);
  const categories = await doc.related("categories");
  return (
    <article>
      <h1>{doc.title}</h1>
      <p>{formatDate(doc.publishedAt)} in {categories.map((c) => c.name).join(", ")}</p>
      {cover ? <img src={cover.url} alt={cover.alt} /> : null}
      <RichText value={doc.body} />
    </article>
  );
}
```

| Name | What it is |
|---|---|
| `doc` | What the page is about, with its fields on it |
| `content` | [The site's content](#reading-content) |
| `media` | `media.get(doc.cover)` gives an image |
| `options` | The owner's choices for [your theme's settings](#settings) |
| `settings.site` | The site's own, such as `title` and `tagline` |
| `user.isSignedIn` | Whether the visitor is signed in as a member |
| `search` | The results, on the search page |
| `path`, `locale`, `now`, `today` | The page's address and language, and the time and day it's drawn |
| `view`, `insights`, `static` | [The order asked for](#more-than-one-order), [what's counted](#whats-read-and-liked-most), and whether the site is exported as files |

`Document` gets all of it too, with the page's `title` and `children`. So does `title`, a function that gives the words for the browser's tab.

**Any component can be `async`**, not only a layout. One that shows the latest posts in the footer can fetch them itself:

```tsx
async function Latest({ content }: Pick<LayoutProps, "content">) {
  const posts = await content.posts.find({ sort: { publishedAt: -1 }, limit: 3, fields: { title: true } });
  return <ul>{posts.map((post) => <li><a href={post.url}>{post.title}</a></li>)}</ul>;
}
```

## Reading content

`content` has every kind of content by its name, such as `content.posts`. `get` gives one or `null`, and `find` a list:

```tsx
const about = await content.pages.get({ query: { slug: "about" } });
const dinner = await content.posts.find({
  query: { categories: { slug: "dinner" } },
  sort: { publishedAt: -1 },
  limit: 5,
  fields: { title: true, cover: true, summary: true },
  with: { categories: true },
});
```

A theme can only read, and only what's live. [Work with content](/guides/build-a-plugin#work-with-content) has everything `find` can do.

Each item has its fields on it, and these too:

- `url`, `type`, `slug`, `id` and `editedAt`. That's when what it says last changed, for an “Updated” date. Publishing alone doesn't change it, and an import keeps the old site's.
- `await post.related("categories")` gives the items a field links to, without those that aren't live. It works the other way around too: `await category.related("posts")`.
- `await post.authors()` gives `[{ name }]`: the public name of whoever made it, or their role. It's empty when nobody on the team did.
- `await post.comments()` gives its [comments](#comments), newest first.

In lists:

- **Name the `fields` you need.** A long list is much quicker to read without its texts. Three more come from the text without it: `words` (`readingTime(post.words)` takes the number), `summary` (its start, about 300 characters) and `embeds` (the addresses of its videos). On 200 long posts, that's about ten times faster.
- **Bring links along** with `with`. Then `post.categories` holds the categories themselves, and no card has to ask for its own.
- **Count** with `await content.posts.find({ query }).count()`, which reads no texts.
- **Follow the owner's order.** They can [order all posts](/guides/writing-and-publishing#put-all-your-posts-in-order) for a home page: `sort: { postOrder: 1 }` follows it, and is newest first until they do. They can also order [the posts of a category or tag](/guides/writing-and-publishing#put-a-series-in-order): `find({ query: { categories: doc.id }, sort: { categories: 1 } })`. Posts without a place come after it, oldest first. `doc.postOrder` is empty when the owner goes by date.

`media.get(id)` gives an image's `url`, `alt`, `width`, `height` and `srcset`, or `null` without one. Crop it with `object-fit: cover`, and the part its owner chose stays in view by itself. Its `srcset` lists WebP copies 160, 320, 480, 720, 960 and 1600 pixels wide, as many as are smaller than the original. Give the `<img>` a `sizes` that says how wide it's shown, and a browser takes the smallest copy that's sharp enough.

`await mainMenu()`, from the SDK, gives the menu the owner made, with its dropdowns, or the site's pages when there's none. If the owner puts a page first, your `home` layout draws the list of posts at `/blog` (or wherever posts live) instead of `/`.

The SDK also has `RichText`, `headings` (for a table of contents), `readingTime`, `plainText`, `formatDate`, `formatMoney`, `Video` and `Highlight`. `formatDate` follows the time zone and date style the owner chose, so use it instead of formatting dates yourself. `formatMoney(doc.price, "USD")` turns a money field's cents into `$12.50`. `<Video url={…} title={…} poster={…} />` shows a picture to press before the player loads, so nobody's browser asks YouTube or Vimeo for anything until then. `poster` is an optional picture of your own; style the rest with `.embed-video`.

## Fields the owner added

The owner can [add fields](/guides/content-types#add-a-field) to their content. Read one by the name on the **Content → Content types** page. It may be empty, or not be there on another site, so check first. A theme never gets one that's marked sensitive:

```tsx
{doc.in_short && (
  <aside>
    <h2>In short</h2>
    <p>{doc.in_short}</p>
  </aside>
)}
```

Formatted text goes in `<RichText value={doc.in_short} />`, and an image in `media.get(doc.photo)`.

## Comments

Put this where [comments](/guides/comments) belong, usually after the article:

```tsx
<Comments doc={doc} />
```

It comes from the SDK and draws nothing until the owner turns comments on for that kind of page. It draws the comments, the answers and the form, all as plain HTML with no script. Style it with its classes, such as `.comments`, `.comment`, `.comment-replies`, `.comment-badge` and `.comment-form`; the end of `styles.css` in either built-in theme has all of them. Pass `title` for another heading.

To draw them yourself, `commentsOf(doc)` from the SDK gives `{ count, open, threads }`, or `null` when there's nothing to show. Post the form to `/account/comment` with `on` (the page's id), `name` and `text`. Comments are text that anyone can write: show them as text. One with `edited` was changed after it was shown, so say so.

## Styles and fonts

`theme/styles.css` is served at `/_theme/styles.css`. Use CSS variables for colors and fonts, so the settings below can change them. Fonts go in `theme/fonts/` as `.woff2` files.

## Settings

A theme decides what the owner can change, in `theme/theme.json`. Each entry under `options` becomes a control on the theme's **Customize** page under **Design**. Give the theme an `id` too, such as `"id": "harbor"`, with only letters and digits: each theme's settings are kept under its id, so they survive switching away and back.

When Claude has changed your theme and you later change the files in your theme folder, the admin offers your new files as an update. Add a `version` and say what changed, newest first, and the owner sees it there:

```json
{
  "version": "1.1.0",
  "releases": [{ "version": "1.1.0", "changes": ["Wider pictures in articles."] }]
}
```

Describe what the owner can change under `options`. Each has a `kind` and a `label`, and may have a `help` text and a `default`. Layouts read the choice in `options`.

| Kind | What the owner gets |
|---|---|
| `text` | A line of text, or a few with `"multiline": true`, up to `maxLength` characters |
| `number` | A number between `min` and `max`, in steps of `step` |
| `boolean` | A switch |
| `choice` | One of a few named `choices`, or any number with `"many": true` |
| `media` | An image from the library. Layouts get its id; `media.get(id)` gives its address and alt text |
| `color` | A color for a CSS variable. Add `contrastWith` (another color setting) to show a readability check |
| `font` | One of a few font stacks for a CSS variable |
| `palette` | A whole set of CSS variables picked as one, such as three tested color sets |

The first five are the same [fields](/guides/content-types#field-kinds) that content types and plugins use.

```json
{
  "options": {
    "accent": { "kind": "color", "label": "Links", "cssVar": "--cf-color-accent", "default": "#1f5fbf", "contrastWith": "background" },
    "header": { "kind": "choice", "label": "Header", "choices": { "split": "Name left, menu right", "centered": "Centered" } },
    "showReadingTime": { "kind": "boolean", "label": "Show reading time", "default": true }
  }
}
```

Offer what suits your theme: Editorial offers three color sets so it always looks right, while Starter lets the owner pick each color.

Layouts read the values as `options.header` and `options.showReadingTime`. A value is always one the theme declared, or its default. Turning options into classes on `<body>` keeps most of them to a line of CSS. Fonts go in `theme/fonts/` as `.woff2` files.

### Dark colors

Both built-in themes offer them with a switch, `darkToo`, which adds a class to `<body>`. `styles.css` then swaps the colors in one place. Starter has one dark set. In Editorial, each color set in `theme.json` has a `--dark-…` version of every color:

```css
@media (prefers-color-scheme: dark) {
  .opt-dark-too { color-scheme: dark; --cf-color-text: var(--dark-text); }
}
```

### Long lists

`<ShowMore>` starts with a few items and adds more when the visitor asks:

```tsx
<ShowMore
  name="latest"
  step={9}
  class="cards"
  items={(limit) => content.posts.find({ sort: { publishedAt: -1 }, limit })}
>
  {(post, id) => <Card id={id} post={post} />}
</ShowMore>
```

The new items appear under the others, and the page stays where it is. Without JavaScript, the button opens the same page with a longer list, such as `/?more=latest-2`. A site exported as files has the whole list in the page, folded away.

- Give each list on a page its own `name`. It's also the `id` of the list.
- Draw one element for each item and put `id` on it, so a visitor without JavaScript lands on the first new one.
- `items` can be a plain list too. A function reads only what's shown.
- `as="ul"` or `as="ol"` makes it a real list, and `label` changes the words on the button. The button has the classes `more` and `button`.

A list shows 500 items at most.

### What's read and liked most

Two more ways to sort put what's read or liked most first. Those with the same number go newest first:

```tsx
content.posts.find({ sort: { "insights.reads": -1 }, limit: 5 });
content.posts.find({ sort: { "insights.likes": -1 }, query: { categories: doc.id } });
```

The order is worked out every ten minutes. Reads count once the owner [turns that on](/guides/readers), and likes are the votes plugins such as Reactions count. `insights.views` and one kind of vote, such as `insights.votes.reactions:hearts`, work too. Until then you get the newest, so the list is never empty.

To show the numbers, ask for them with the list, or for one item:

```tsx
const posts = await content.posts.find({ limit: 5, with: { insights: true } });
const hearts = posts[0].insights.votes["reactions:hearts"] ?? 0;

const here = await insights.get(doc.id);
```

Each has `views`, `reads`, `likes`, `votes` and `polls`, and a plugin's own tallies, such as `insights["sharing:shares"]`. What a plugin counts has its name in front, and isn't there while that plugin is off. Reactions counts the votes `reactions:hearts` and `reactions:likes`, and the poll `reactions:stars`, such as `{ "4": 2, "5": 9 }`. These numbers are from the last ten minutes too.

### More than one order

`view` is what an address says after `?view=`, so one page can show its list in several ways:

```tsx
const read = view === "most-read";
const posts = (limit) => content.posts.find({ sort: read ? { "insights.reads": -1 } : { publishedAt: -1 }, limit });

<nav aria-label="Order">
  <a href={path} aria-current={read ? undefined : "true"}>Newest</a>
  <a href={`${path}?view=most-read`} aria-current={read ? "true" : undefined}>Most read</a>
</nav>
```

You choose the names, in lowercase letters, digits and dashes. `<ShowMore>` keeps the view, and search engines are told it's all one page. An exported site has only the first view, so leave the links out when `static` is true.

### Parts that change by themselves

Pages are kept ready and drawn again only when your content changes. So "Open now" or "3 days to go", written in a layout, would go stale. Put it in `theme/fresh/`, one file for each:

```tsx
// theme/fresh/open-now.tsx
export default function OpenNow({ now, from, until }) {
  const hour = Number(now.slice(11, 13));
  return <p>{hour >= from && hour < until ? "Open now" : "Closed"}</p>;
}
```

Then show it in a layout:

```tsx
import { Fresh } from "@contentflurry/theme-sdk";

<Fresh part="open-now" seconds={60} props={{ from: 9, until: 17 }}>
  <p>Open from 9 to 5</p>
</Fresh>
```

The page stays kept, and this part is drawn again once it's `seconds` old: from 1 to 86400, or 60 if you leave it out. It's drawn on the server, so the page needs no script. It gets your `props` beside what a layout gets, and `now` is the time in UTC. Like all theme code, it's never told who is visiting: everyone sees the same one.

What you put inside shows if the part fails, and in an exported site, where nothing can be drawn again.

### Interactive parts

A calculator, a quiz or a list people can sort needs code in the visitor's browser. Put it in `theme/interactive/`, one file for each, with a [Preact](https://preactjs.com/guide/v10/hooks) component as its default export:

```tsx
// theme/interactive/savings.tsx
import { useState } from "preact/hooks";

export default function Savings({ rate }: { rate: number }) {
  const [amount, setAmount] = useState(100);
  return (
    <label>
      Each month
      <input type="number" value={amount} onInput={(e) => setAmount(Number(e.currentTarget.value))} />
      After a year: {Math.round(amount * 12 * (1 + rate / 100))}
    </label>
  );
}
```

Then show it in a layout:

```tsx
import { Interactive } from "@contentflurry/theme-sdk";

<Interactive part="savings" title="Savings calculator" height={120} props={{ rate: 4 }}>
  <p>At 4%, saving 100 a month makes 1,248 in a year.</p>
</Interactive>
```

- `title` says what it is to people using a screen reader.
- `props` is all it knows. Read what it needs in the layout and pass it on. It has to be plain data: text, numbers, lists and objects. Anyone can read it, like the rest of the page.
- `height` is about how tall it starts. It then grows and shrinks with its content.
- What you put inside shows to visitors without JavaScript.

Each one runs in a frame of its own. Your `styles.css` applies inside, but the frame can't see or change the page around it, read cookies, keep anything after the visitor leaves, or load from other websites. Links open in the page. The admin is at the same address as the site, so this is what makes a stranger's theme safe to try.

Only pages that show an interactive part load any JavaScript. Try plain HTML first: `<details>` opens and closes, and a form can search, without any.

### Blocks people add while writing

`RichText` draws every block in the editor, so there's nothing to add to your layouts. Give these classes a look in `styles.css`:

| Class | What it is |
|---|---|
| `.callout`, `.callout-tip`, `.callout-warning` | A box. The last two start with `.callout-label`, which says "Tip" or "Warning" |
| `.banner` | Usually a heading, a sentence and a button |
| `.features` and `.feature` | The row, and each one in it |
| `.button` | The link in a button, inside `.button-row` |
| `.image-left`, `.image-right`, `.image-center` | The `<figure>` of an image put somewhere. Float the first two, and give them space and `clear` what comes after the text |
| `.image-small`, `.image-medium`, `.image-large` | The same `<figure>`, and how wide it is. An image at full width has none of these |
| `.cf-piece` | Around what a plugin shows, when someone put it in the text |
| `.cf-note` | Words that open a note, such as a term. It's a `<button>` that looks like text |
| `.cf-note-card` | The note it opens, with `.cf-note-title` and `.cf-note-link` in it. It looks fine without your styles, in your `--cf-color-background` and `--cf-color-text` |

Without styles they still read well: a callout is plain text and a button is a link.

### Blocks of your own

A theme can add blocks to that list, such as a testimonial. Name it in `theme.json`:

```json
"blocks": {
  "testimonial": {
    "label": "Testimonial",
    "hint": "What someone said, and who",
    "start": ["text", "text"]
  }
}
```

It's in the editor's **+ Block** list at once. `start` is what a new one has in it, to type over: any of `heading`, `text`, `list` and `button`. People can add pictures and more text themselves. In Markdown, and for AI agents, it's `::: testimonial`, the text, then `:::`.

Then give it a look in `styles.css`, as `.block-testimonial`. If it needs different HTML, draw it in `index.tsx`:

```tsx
export default defineTheme({
  // …
  blocks: {
    testimonial: ({ children }) => {
      const words = children.slice(0, -1);
      return (
        <figure class="testimonial">
          <blockquote>{words}</blockquote>
          <figcaption>{children.at(-1)}</figcaption>
        </figure>
      );
    },
  },
});
```

`children` is a list with one entry for each thing in the block, so you can put them where you like.

What people type is ordinary text, headings and pictures, and only the name is yours. So search finds it, links in it are checked, and when the owner switches to a theme without your block, the words stay and only the look goes. Choose blocks that still read well that way. Editorial's **Key points** is one to copy.

### Places for plugins

Put a `<Slot>` wherever plugins may show. The owner chooses what goes in each under **Design → Plugin places**.

```tsx
import { Slot } from "@contentflurry/theme-sdk";

<Slot name="footer" />
```

Themes share four names. Use them where they fit, so an owner's choices still work when they switch to your theme:

| Name | Where it goes |
|---|---|
| `top` | Under the header, on every page |
| `article.start` | Between an article's title and its words |
| `article.end` | After an article |
| `footer` | Above the footer, on every page |

- Write the name out in the tag. The admin finds your places by reading your files.
- For a place of your own, name it in `theme.json`: `"places": { "sidebar": "Beside every article" }`.
- An empty place leaves nothing behind, so don't wrap it in a box with a border or padding.
- What you put inside a slot shows before the plugins. A plugin made to replace it, like Related posts, takes its place.
- An owner can put any plugin in any place, so style widgets such as `.cf-contact` to look right in all of them. `.cf-answers` is around any widget with buttons that change it, such as hearts, and a pressed one has `aria-pressed="true"`. `.cf-part` is around a plugin's interactive part, which gets your styles inside too.

### The email to subscribers

If the site [emails new posts to subscribers](/guides/subscribers), your theme can draw that email. Add `email.tsx` next to `index.tsx`. Without it, the site uses a plain design with the owner's logo and color.

```tsx
import type { EmailProps } from "@contentflurry/theme-sdk";

export default function Email({ settings, posts, opening, footer, stopUrl }: EmailProps) {
  return (
    <html lang="en">
      <body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto">
        <h1>{settings.site.title}</h1>
        {opening ? <p>{opening}</p> : null}
        {posts.map((post) => (
          <p>
            <a href={post.url ?? "/"}>{post.title}</a>
          </p>
        ))}
        <small>
          {footer} <a href={stopUrl}>Stop these emails</a>
        </small>
      </body>
    </html>
  );
}
```

- `posts` is often one post, and more when the owner sends them once a day.
- Put styles on each element. Many mail apps leave out style sheets, scripts and web fonts.
- Write addresses as you do on pages, such as `/blog/soup`. The site makes them whole.
- Everyone gets the same email, and your theme never sees who is on the list. `stopUrl` becomes each person's own link. If you leave it out, the site adds a line with it.
- If drawing it fails, people get the plain design, so nobody misses a post.

The owner sees it under **Audience → Subscribers → Look**, and `contentflurry theme test` checks that it can be drawn.

### Suggesting content types, pages and plugins

A theme can't add content or install plugins. If it works best with them, say so under `recommends`, and the Theme page lists each one, marks what the site already has, and explains how to add the rest:

```json
"recommends": {
  "types": [{ "id": "books", "label": "Books", "why": "The home page shows a shelf of books" }],
  "pages": [{ "id": "books", "label": "Books", "why": "Every book, with its cover" }],
  "plugins": [{ "id": "reading-time", "label": "Reading time" }]
}
```

`pages` are ones your theme draws in a way of its own, by `doc.slug`. The `id` is the page's address, here `/books`, and the `label` its title. The owner makes one with a button, also right after an import, and it's live with your design at once.

Write the theme so it still works without them: a site that hasn't added books should simply show no shelf.

## The sandbox

Themes run in a WebAssembly sandbox: no files, no network, no clock (use `now`), and a time and memory limit. Every read goes through the site, which is how pages are cached and updated when content changes. A theme can't reach anything a visitor shouldn't see. Only [interactive parts](#interactive-parts) run in the browser, each shut in a frame of its own.

## Share it on npm

Once your theme is on npm, anyone can try it on their site by its name.

1. In `theme.json`, set these:
   - **`id`**: a word of your theme's own, such as `harbor`, with only letters and digits. Owners' settings are kept under it, so never change it later. If you started from a copy of Editorial or Starter, replace theirs.
   - **`name`** and **`description`**: what people see on the Design page.
   - **`version`**: such as `1.0.0`.
   - **`releases`**: what changed in each version, newest first. Owners read it before they update.
2. Add a `package.json` next to it:

   ```json
   {
     "name": "contentflurry-theme-harbor",
     "version": "1.0.0",
     "description": "Calm pages for small clubs.",
     "keywords": ["contentflurry-theme"],
     "license": "MIT",
     "repository": "https://github.com/you/harbor"
   }
   ```

   The `version` has to be the same in both files. Keep the keyword `contentflurry-theme`, so people find it.
3. [Make an npm account](https://www.npmjs.com/signup) if you don't have one, and run `npm login`.
4. In your theme's folder, run `npm publish`. Everything in the folder becomes public, so check that nothing private is in it. `npm publish --dry-run` lists the files without publishing.

For a new version, raise both version numbers, add to `releases` and publish again. Each owner sees what's new and decides.

A site takes only your `.tsx`, `.ts`, `.jsx` and `.js` files, `styles.css`, `theme.json`, and the `.woff2` files in `fonts/`, with `index.tsx` at the top. It has to be a whole theme, so one with `extends` can't be shared. It never installs other packages, so a theme can import only its own files and the theme SDK. It can have 200 of those files, 1 MB in all, and 12 fonts of up to 512 KB each. In `styles.css`, write a font's address as `/_theme/fonts/name.woff2`. The site adds the font's fingerprint to that address in your styles and pages, so browsers keep it for a year and get a new one as soon as it changes. It does the same for your stylesheet: link it as `<link rel="stylesheet" href="/_theme/styles.css" />`, exactly so, and pages name it with its fingerprint.

## With Claude

Ask Claude to change your theme. It proposes a complete new version, the site checks that it compiles and renders, and you preview it and switch to it under **Design**. You can switch back at any time.
