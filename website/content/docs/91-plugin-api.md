---
title: Plugin reference
section: Reference
order: 91
summary: Everything in a plugin, and everything its functions get. New to it? Start with “Your first plugin”.
---
```tsx
export default definePlugin({
  name: "hello",
  version: "1.0.0",
  description: "Says hello.",
  widgets: { hello: { areas: ["footer"], render: () => <p>Hello!</p> } },
});
```

## What a plugin has

| Key | What it's for |
|---|---|
| `name`, `version`, `description` | Who it is. The owner reads the description before they approve it |
| `permissions` | [What your code can't show that it needs](/docs/permissions-and-limits#say-it-yourself). Most plugins leave it out |
| `content` | [What it keeps or brings](/docs/plugin-content) |
| `settings` | [What the owner can change](/docs/plugin-settings) |
| `widgets` | [What it shows](/docs/widgets) |
| `actions` | [What its forms do](/docs/forms-and-actions) |
| `insights` | [Events it counts](/docs/count-what-people-do) |
| `events`, `sends` | [What it hears, and what it tells other plugins](/docs/events-and-schedules) |
| `schedules` | [What runs by itself](/docs/events-and-schedules#schedules) |
| `services`, `webhooks` | [Other companies' APIs](/docs/services) |
| `emails`, `people`, `groups` | [People it emails, knows and lets in](/docs/people-and-email) |
| `remembers` | [What it keeps for a visitor, such as a cart](/docs/orders-and-stock#a-cart) |
| `admin` | [Pages in the admin](/docs/admin-pages) |
| `before`, `suggests` | [Checks and rules before publishing](/docs/checks-and-rules) |
| `notes` | [Notes that open from words in the text](/docs/notes) |

### A widget

| Key | What it's for |
|---|---|
| `render` | What it shows |
| `areas` | Where it fits, starting in the first |
| `label` | What the owner calls it |
| `options` | What the owner chooses for each place |
| `fresh` | Draw it again once it's this many seconds old |
| `answers` | Its forms change the widget, not the page |
| `instead` | Show it in place of what the theme puts there |

### A service

| Key | What it's for |
|---|---|
| `host` | Its exact address. Left out, the owner fills it in |
| `why` | Finishes “This is to …”, for the owner |
| `help` | Where the owner finds what to fill in |
| `key` | It needs a key: `label`, `url`, `header`, `prefix`, or `account` for Google |
| `signs` | How it signs its webhooks: `style`, `header`, `prefix` and `encoding` |
| `redirects` | Its pages you may send visitors to |
| `optional` | Your plugin is useful without it |

## What every function gets

One object. Take what you need from it, such as `({ doc, content })`.

| Name | What it is |
|---|---|
| `doc` | The item it's about, with its fields on it. Null when it's about nothing in particular |
| `path`, `locale` | The page's address, and its language |
| `now`, `today` | The time (UTC), and the day where the site is |
| `siteUrl` | The site's address without a slash at the end, or null |
| `options` | What the owner chose in your settings |
| `branding` | What visitors see about the site, such as `branding.title` |
| `money(1250, "USD")` | `$12.50` |
| `log("…")` | Writes a line to the site's log |

Some only come where they make sense:

| Name | Where |
|---|---|
| `actions.send` | The address of an action, for a form |
| `widget` | In a widget: its `area`, and what the owner chose in its `options` |
| `req` | In an action, a webhook or an admin page |
| `event` | In events, schedules and `prepare`: `id`, `name`, `at`, `data` |
| `texts`, `missing` | In `notes` |

## content

[All of it](/docs/content-api): `find`, `get`, `create`, `update`, `upsert`, `publish`, `remove`, `related`.

## user

Whoever is using the site right now.

| Call | What it does |
|---|---|
| `user.isSignedIn` | True or false. Null on a site without members, and when nobody is waiting |
| `user.me` | The member who sent the form, with `email`. Only for a plugin with fields that [`eraseOnRequest`](/docs/fields#erase-what-says-who-someone-is) |
| `user.get(name)`, `user.set(name, value)` | What you [remember](/docs/orders-and-stock#a-cart) for them |
| `user.joinGroups([name], { until })`, `user.leaveGroups([name])` | One of your groups |
| `user.subscribe(email)` | Asks them to confirm they want new posts |
| `user.email({ subject, text })` | Emails the member who sent the form |

## req

| Call | What you get |
|---|---|
| `req.form()` | What was typed: `const { email } = req.form()` |
| `req.query("days")` | What's after `?` in an admin page's address |
| `req.json()`, `req.text()` | What a service sent |
| `req.header("x-id")` | A header of it |
| `req.signed` | Whether the site checked the service's signature |

## insights

| Call | What it does |
|---|---|
| `insights.get(id)` | `{ views, visits, reads, likes }`, and your events |
| `insights.get({ from, to })` | Views, visits, reads, `seconds` and `depth` in some days |
| `insights.find({ from, to, by })` | The same in [groups](/docs/insights#chart-readers-over-time) |
| `insights.find({ sort, limit })` | What has the most |
| `insights.find({ event, by })` | [One event in groups](/docs/insights#one-event-in-groups) |
| `insights.record(event, { id, choice, value, details })` | [Counts one of your events](/docs/count-what-people-do) |
| `insights.undo(event, { id })` | Takes back what this visitor recorded |
| `insights.recorded(event, { id })` | What this visitor recorded, or null |

## people

`members`, `staff`, `subscribers`, and your own kinds, such as `people.customers`.

| Call | What it does |
|---|---|
| `people.members.get({ query: { email } })` | One, or null |
| `people.members.find({ query, limit, skip })` | Several. `query` takes `email`, `group`, `role` or `banned` |
| `….count()` | How many |
| `people.customers.create({ email })` | Keeps someone, in your own kinds. For `subscribers`, it asks them to confirm |
| `….email({ subject, text })` | Emails each of them |
| `people.subscribers.find().email({ doc: id })` | Sends the site's own email about a page |
| `….joinGroups(names, { until })`, `….leaveGroups(names)`, `….getGroups()` | Your own groups |
| `….ban()`, `….unban()`, `….unsubscribe()`, `….remove()` | Needs a `query` after `find` |

## groups

| Call | What it does |
|---|---|
| `groups.get(name)` | One of yours, with `label`, `what` and `join`, or null |
| `groups.find()` | All of yours |
| `groups.create({ name, label, what, join })`, `groups.update(name, words)`, `groups.remove(name)` | Groups your definition doesn't name. The owner approves it |
| `groups.get(name).members.add([{ email, until }])` | At most 1,000 at a time |
| `groups.get(name).members.remove([{ email }])` | |
| `groups.get(name).members.has({ email })` | True or false |
| `groups.get(name).members.find({ limit, skip })` | The newest first |

## counts and storage

| Call | What it does |
|---|---|
| `counts.stock.get(id)`, `counts.stock.get(ids)` | 0 when never set |
| `counts.stock.set(id, value)` | Sets it |
| `counts.stock.add(id, by, { max })` | The new number, or null when it would go below 0 or past `max` |
| `counts.change([{ name, id, by, max }])` | Several, all or nothing |
| `storage.get(key)`, `storage.set(key, value)` | Small things you keep for yourself |

## services, email and events

| Call | What it does |
|---|---|
| `services.mailer.post(path, { body, form, headers })` | Asks the service you named `mailer`. Also `get`, `put`, `patch` and `delete`. Answers with `status`, `ok`, `headers`, `text()`, `json()` |
| `services.mailer.connected` | Whether the owner filled in what it needs |
| `email({ to, subject, text })` | Emails someone who gave you their address |
| `events.send(name, data)` | Tells other plugins something in your `sends` |

## content.media

| Call | What it does |
|---|---|
| `content.media.get(id, { size })` | `url`, `alt`, `width`, `height`, `mime`, `srcset` and `focus`, or null. |
| `content.media.find({ query: { folder, tag }, size, limit, after })` | Pictures in the media library. |
| `content.media.upload({ from, path, filename, alt })` | Saves an image from a service. |

`size` is `"small"`, `"medium"`, `"large"`, `"original"` or a width such as `800`. It gives the smallest copy the site already made that's at least that wide, so asking never makes a new file. To bring the pictures of a list along, use `with: { cover: { size: 300 } }` on `find`.

## Where each thing works

| | Widget | Action | Event, webhook, schedule | Check | Admin page |
|---|---|---|---|---|---|
| Read content | ✓ | ✓ | ✓ | ✓ | ✓ |
| Change content | | ✓ | ✓ | | |
| Calling a service, emails | | ✓ | ✓ | | |
| `insights.record`, without `onePer` | | ✓ | ✓ | | |
| `insights.record` with `onePer`, `user.set` | | ✓ | | | |
| People and groups | | ✓ | ✓ | read | ✓ |

## What to import

All from `@contentflurry/plugin-sdk`:

| | |
|---|---|
| `definePlugin` | Wraps your plugin, so your editor can help |
| `f` | [Fields](/docs/content-api#fields) |
| `Picture` | `<Picture media={post.cover} alt="" class="cover" />` |
| `Interactive` | [A part that runs in the browser](/docs/interactive-parts) |
| `Chart`, `Layout` | [Charts and layout](/docs/admin-pages) for admin pages |
| `grouped(12345)` | `12,345` |
