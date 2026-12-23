# Plugins

Loads plugins, runs them in the [sandbox](../render/README.md#the-sandbox), and hands them only what the owner approved. How to write one is in the [plugin guide](https://contentflurry.com/docs/first-plugin).

```ts
const plugin = await loadPlugin("./plugins/guestbook");
plugin.info.permissions; // what it asks for

await host.widgets.draw("footer", "/about"); // the widgets there
await host.call("guestbook", "actions/sign", { req: { form: { name: "Ada" } } });
```

Each function in a plugin is written where it's named, and `host.call` runs one by that path, such as `actions/sign` or `widgets/form`. It runs in a new sandbox each time, with a second and 32 MB. It has no memory of the last run: what it wants to keep, it saves as content of its own type.

What the host does with plugins is grouped by subject, with the [verbs of the core](../core/src/data/README.md#the-other-subjects) (D-229). What's about plugins themselves is on the host: `find`, `status`, `save`, `remove`, `isActive`.

| | |
| --- | --- |
| [`widgets`](src/host/widgets.ts) | Where each one shows, moving it, its options, and drawing it |
| [`settings`](src/host/settings.ts), [`services`](src/host/services.ts) | What the owner chose, and the keys they filled in |
| [`pages`](src/host/pages.ts) | A plugin's pages in the admin |
| [`forms`](src/host/forms.ts), [`hooks`](src/host/hooks.ts) | Who handles what a visitor or a service sends |
| [`jobs`](src/host/jobs.ts), [`checks`](src/host/checks.ts) | Reacting to changes, schedules, and looking before something is published |
| [`notes`](src/host/notes.ts) | Words in the text of a page that open a note |

What a plugin's code asks the site for comes in one place, [`asks.ts`](src/host/asks.ts): a table with a function for each thing a plugin can do. One to add goes there. `notWhileWaiting` and `notInWidget` refuse what can't be done while a page is drawn.

## What a plugin may do

[`infer.ts`](src/infer.ts) reads the plugin's compiled code and works out what it needs: types, fields, conditions, people and images (D-234). It's a help for authors and not a safeguard. What it misses is refused by the broker, and the message says what to add to `permissions`, which is written [as a role is](https://contentflurry.com/docs/permissions-and-limits#say-it-yourself).

[`permissions.ts`](src/permissions.ts) turns both into asks, one text for each thing the owner approves. About content, an ask holds a role's permission as JSON. `isAllowed` says whether what was approved already covers one, so an update that needs no more doesn't wait.

The rest can't be left out by mistake or on purpose, because it comes from the definition itself: kinds of content that get pages, checks before publishing, events it reacts to and sends, schedules, what it counts, code it runs in their browsers, and services it contacts.

`describePermission` writes the line the owner reads. `permissionsOf` turns what was approved into the [permissions](../core/src/access/README.md) of a role, so the broker treats a plugin like anyone else. When the owner keeps it within a role, `principalOf` adds that role as a second one it has to satisfy. A plugin runs once everything it asks for is approved. A new version that asks for more waits again.

## A widget that answers

A widget with `answers: true` has forms that change the widget, for the visitor who pressed (D-167).

1. The page is the same for everyone and stays cached. The widget is a fresh part of it, drawn again every minute.
2. A form in it goes to `/_p/<plugin>/<action>`, with the widget and the page in the address. The site finds the page itself, runs the action, and draws the widget again for this visitor.
3. [The answer script](../core/assets/page/answers.js) puts that in the page. Without scripts, it opens as a page of its own.

`insights.record` counts an event with `onePer` once for each browser or member (D-239). The plugin gets totals, and what the visitor who's asking chose. The number that tells browsers apart stays with [the server](../server/src/extensions/plugin-forms.ts), and only what's hashed from it is [stored](../core/src/data/insights.ts).

## Code in the browser

A `.tsx` file in a plugin's `interactive` folder runs in the visitor's browser (D-127). [`interactive.ts`](../render/src/interactive.ts) makes each into one page with everything it needs, and `<Interactive>` in a widget becomes a frame that shows it. Themes have the same.

The browser treats the frame as another website, so it can't reach the page, the cookies or the admin. Its policy loads nothing from elsewhere, the [page's own policy](../core/src/net/page-policy.ts) keeps it from opening another website in its frame, and calls between browsers are removed before its code starts.

## When one goes wrong

Nothing a plugin does can stop a page from showing, or something from being saved or published.

- A widget that fails is left out of the page.
- After three failures in a row a plugin is turned off and the owner is told. What a visitor sends to a form doesn't count, or anyone could turn it off.
- A check before publishing can warn, and only that. One that fails is skipped and noted.
- Reactions and schedules wait in a queue, saved with the change that caused them, and run afterwards.

## Notes in the text

A plugin's `notes.find` gets the text of a page and says which words open a note. [`notes.ts`](../render/src/notes.ts) in render marks them, and `RichText` draws them. `host.notes.find` passes on only text the plugin may read, as the broker says. What it returns as `missing` waits in the queue, for its `notes.prepare`.

## Pages in the admin

A plugin's `admin` pages are drawn like its widgets: JSX becomes a tree of plain objects in the sandbox ([`jsx-runtime.ts`](../plugin-sdk/src/jsx-runtime.ts)), and [`fragment.ts`](src/fragment.ts) keeps only what's safe. There, and only there, `chart` nodes become SVG in [`charts.ts`](src/charts.ts), and links that start with `?` go to the same page. No plugin code runs in the admin. Who may open one is the broker's to say (`openPluginPage`, which asks for `see` on `plugins`).

## Contacting a service

A plugin names a service and a path. [`services.ts`](src/services.ts) adds the address the owner approved and the owner's key, so the plugin never has either in its hands. A Google service account is a kind of key: the site signs in with it at the fixed `oauth2.googleapis.com`, and sends only the token, which stays in memory. Other hosts, redirects and private addresses are refused. Pages and checks before publishing can't wait for one.

## Where things are

| | |
| --- | --- |
| [`definition.ts`](src/definition.ts) | What a plugin's definition can have in it |
| [`load.ts`](src/load.ts) | Reading a plugin from its files |
| [`handler.ts`](src/handler.ts) | What a function in a plugin gets |
| [`host.ts`](src/host.ts), [`host/`](src/host) | Running its functions, and everything above |
| [`infer.ts`](src/infer.ts) | What its code needs |
| [`permissions.ts`](src/permissions.ts) | What it asks for, in words and as permissions |
| [`services.ts`](src/services.ts) | Requests to other companies |
| [`fragment.ts`](src/fragment.ts) | Turns what its JSX describes into safe HTML |
| [`charts.ts`](src/charts.ts) | Charts on a plugin's admin page, as SVG and a table |
| [`where.ts`](src/where.ts) | The file and line of an error |
| [`testing.ts`](src/testing.ts) | `testPlugin`, a small site in memory for a plugin's tests |

Finding, updating and undoing plugins is the same for themes, in [Extensions](../server/src/extensions/README.md).
