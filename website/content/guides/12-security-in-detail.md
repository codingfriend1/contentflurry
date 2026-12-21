---
title: Security in detail
section: Reference
order: 95
summary: How ContentFlurry is made to protect your site, its limits today, and how to report a problem.
---
Many attacks on websites come through plugins, which on most systems run with full access to the site. ContentFlurry starts from the other end: a plugin is made to get only what you give it.

This page says how it's designed to work. No software is free of mistakes, so it isn't a guarantee, and **nobody outside the project has checked ours yet**. Read [what to expect today](#what-to-expect-today) before you rely on it.

## Who we defend against

| Threat | Main defenses |
|---|---|
| A buggy or malicious plugin | WebAssembly sandbox in a thread the site can end, permissions you approve, time and memory limits, auto-off after repeated failures |
| A malicious theme | The same sandbox: no files, network or secrets, and data only through the broker |
| An AI agent misled by text on a page | Drafts by default, its own limited permissions, content marked untrusted, activity log, rollback |
| A visitor attacking forms | Same-site checks, rate limits, validation, plugin forms only on the site's own address |
| Someone stealing a sign-in | Passkeys, which resist phishing, hashed session tokens, `httpOnly` `SameSite=Strict` cookies |
| An author injecting scripts | Structured rich text, escaping by default, and old HTML is cleaned down to a short list of safe elements each time it's drawn |

## Sign-in

- **Passkeys, no passwords.** They resist phishing, and there's no password to reuse or leak.
- **No public sign-up for the admin.** People who help run the site join through a one-time invite link that works once, for 7 days. Only a hash of each link is stored.
- **Sessions** last 30 days and can be ended everywhere at once. Only a hash of the session token is stored.
- **Adding or removing a passkey** needs a recent sign-in, so a stolen cookie alone can't add an attacker's key.
- **Giving someone access, changing what code runs, or undoing the whole site** asks for your passkey again, unless you used it in the last five minutes. That covers invitations, sign-in links for others, roles, what Claude can do, approving plugins, restoring a backup, and removing people or downloading and erasing their data. Confirming also replaces the session, so a stolen copy of it stops working.
- **You can add your own sensitive actions**, such as publishing pages or switching the theme. Claude and plugins can't do those at all, since nobody is there to confirm.
- **Preview links belong to whoever made them.** A link stops working after a day, or a week when Claude made it, and as soon as that person, or Claude, can no longer open the draft.
- **Images are private until a live page uses them.** Until then, only people who work on your site can open one, and a preview link opens only the images on its own pages.
- **Rate limits** on sign-in and passkey attempts, and every failure goes in the activity log.

## Permissions

One set of rules covers people, Claude, plugins and the keys you give other tools, and every check happens in the broker. Everything is closed until a permission in a role opens it, including kinds of content you add later. Permissions only add, so there's no order to get wrong. [You can make your own roles](/guides/people-and-sign-in#your-own-roles), down to single fields. [A field marked sensitive](/guides/content-types#add-a-field) never reaches visitors, themes or search, and Claude, keys and plugins get it only when you allow that field by name. A key or Claude can never do more than the person it works for. Claude's role doesn't publish unless you let it, and Claude can never delete. Nobody can make someone an owner, and a restore can't bring back someone you removed.

## On the web

- A strict Content Security Policy on the admin: no inline scripts, and only scripts that come from your own site.
- Your public pages refuse every script a theme or plugin puts in them. A theme's [interactive parts](/docs/first-theme) each run in a frame the browser treats as another website, so they can't act as you or read your visitors' cookies. What someone types into such a part is in the theme's hands, so choose themes you trust.
- Form protection with signed tokens and same-site checks.
- `nosniff`, a strict referrer policy, and no framing of the admin.
- Rich text links only allow safe schemes (`http`, `https`, `mailto`, `tel`, relative).
- What visitors can send is limited in size and in how often, and a form that fails never turns off its plugin.
- Uploads are checked by their bytes, not their names; SVG isn't accepted, and files are served with a sandboxing policy.

## Outbound requests

Your site contacts other addresses only when you ask it to: the WordPress importer, any [webhooks](/docs/webhooks) you add, your mail server once you [set up email](/guides/email), and your own storage once you [send backups off the server](/guides/backups). All of them reach public addresses only. The importer checks every address, also after a redirect, and connects only to the one it checked. Webhooks, email and backup storage check it as the connection is made. Webhooks and backup storage don't follow redirects.

Your site also asks npm for a [plugin](/guides/plugins) you look up there, and for new versions once you turn that on. It only ever asks registry.npmjs.org, doesn't follow redirects, and uses only what npm signed: the signature covers the name, the version and a checksum of the file. The same goes for everything an update brings. Nothing in a package runs while it's fetched.

A plugin can contact another service only at the exact address you approved. Requests use HTTPS, never reach your own network and don't follow redirects. The site adds your key itself, so the plugin never has it. What no sandbox can stop is a plugin sending something it may read to a service it may contact, so the approval page lists both.

Webhook messages are signed, go only over https, and say what happened and to which item, never what you wrote or who did it.

Email always goes over an encrypted connection, or not at all. The mail password is locked with your site's secret, so a copy of the database or a backup doesn't reveal it, and it's never sent to a server other than the one it was typed for.

Backups sent off the server are locked first, with a key that can only lock. The recovery key that opens them is never kept on the server. Your storage can see how many files there are, their sizes and when they arrived, but not names, pages or images.

## Logs and audits

The server writes one line for each request and one for each entry in the activity log, on standard error.

- **In a terminal** the lines are easy to scan: the time, a colored level (INFO, WARN, ERROR), a tag such as `[http.request]` or `[security.signin.failed]`, then the details. Security events are purple, warnings yellow and errors red. Set `NO_COLOR` to turn colors off.
- **Anywhere else**, such as a host's log viewer or a file, each line is one JSON object, ready for a log collector. Set `CONTENTFLURRY_LOG_FORMAT` to `json` or `pretty` to choose, and `FORCE_COLOR=1` for colors in a viewer that shows them.

Every line has the time in UTC to the millisecond, a level and a message. A request line adds the method, the path (never the query, which can hold tokens), the status, how long it took, the shortened address, who was signed in and a request id. That id is also sent back in the `X-Request-Id` header and appears on every security or activity line the request caused, so a report can be traced from start to finish. Sign-ins, sign-outs, failed sign-ins, refused requests, role and permission changes, backups and restores are all there, alongside the Activity page in the admin.

Secrets, sign-in tokens, cookies and email addresses are hidden before a line is written.

### When something changes the activity log

Only your site should ever write in its activity log. Someone who got into the database another way could change it to hide what they did, so each entry has a seal that depends on the entry before it and on your site's secret. When an entry is changed, added or taken out, the seals don't fit any more. **Home** and **Site health → Activity** then say so, until you've looked into it and said that you have.

It can also happen after you change the secret. Entries that got too old, and the names of people you erase, are taken out by the site itself, so those don't count.

Someone who has both the database and the secret can make seals that fit. Against that, have your server's log collected somewhere else: it has a copy of each entry, with its seal.

### Who sees an error's details

| Who | What they see |
|---|---|
| Visitors, signed-in people, scripts and Claude | A plain message, and a reference number for an unexpected error |
| People who manage plugins and themes | Also the plugin's or theme's own error message |
| You, the owner, in **Site health → Errors** | The same details as the log, for recent errors. Admins can't see them |
| Anyone who can read the server log | Everything: the error, its stack trace and what caused it, under the same reference |
| You, running `contentflurry dev` on your own computer | The stack trace in the browser too |

To look into a report, paste its reference into the search on **Site health → Errors**, or search the log for it. The page keeps up to 100 different errors for 30 days after each last happened, with no addresses or names of who was signed in. They're stored beside the database, not in it, so they aren't in backups. Keep the log to people who run the site, because a stack trace shows how the server is laid out. Use `start`, never `dev`, for a live site.

The secret part of an invite link is hidden, and people appear by id rather than by name, because logs often end up with your host or in other tools, where erasing someone can't reach. Your host or a proxy in front of the site may keep its own access log, which can include full addresses and queries; ask them what it holds and for how long.

## Comments

Anyone can write a comment, so we treat each as hostile. It's plain text, escaped wherever it shows, and web addresses in it aren't links. Posting one takes a confirmed email address, works only from your own site's pages, and has limits. AI agents and API keys can't read comments at all, because a comment could hold instructions aimed at them. A plugin reads the ones on your site only if you approve it, and can't see who wrote them.

## Privacy

No telemetry, no third-party requests unless you set up a webhook, email or a plugin that contacts a service, no cookies for visitors until they sign in or press something like a heart, and plugin data that holds personal details (like a subscriber list) is seen only by people who manage the site, and hidden from AI and other plugins unless you grant it by name.

**Site health → Privacy** in the admin lists everything the site keeps about people, why, and for how long. The list is checked against the database on every change to ContentFlurry, so that something new isn't left out. Ended sign-ins, used links and old activity are deleted automatically. The same page can start a privacy notice for your visitors: a draft from your site's settings, with the parts only you know left in square brackets. It isn't legal advice, so check it against the laws that apply to you. It names each cookie the site can set, which are only those someone needs for what they did, such as signing in or pressing a heart, and says why the site may keep each thing.

## If you find a problem

[Tell us privately on GitHub](https://github.com/codingfriend1/contentflurry/security/advisories/new), so it can be fixed before others know. The [security policy](https://github.com/codingfriend1/contentflurry/blob/main/SECURITY.md) says what to send and what happens then.

## What to expect today

ContentFlurry is young. We test it ourselves, also by trying to break in, but nobody else has checked it yet. Until someone has, use it for trying things out, not for a site where a break-in would hurt. It comes [as is](/disclaimer), without warranty.
