---
title: Security in detail
section: Reference
order: 95
summary: How ContentFlurry is made to protect your site, and its limits today.
---
This page says how it's designed to work. No software is free of mistakes, so it isn't a guarantee, and **nobody outside the project has checked ours yet**. Read [what to expect today](#what-to-expect-today) first.

## Who we defend against

| Threat | What's in the way |
|---|---|
| A buggy or malicious plugin | A sandbox, permissions you approve, limits on time and memory, and turning it off when it keeps failing |
| A malicious theme | The same sandbox: no files, network or secrets |
| An AI agent misled by text on a page | Drafts by default, its own permissions, an activity log and rollback |
| A visitor attacking forms | Same-site checks, limits on how often and how much, and validation |
| Someone stealing a sign-in | Passkeys, hashed session tokens and strict cookies |
| An author injecting scripts | Structured text, escaping, and old HTML cleaned each time it's drawn |

## Sign-in

- **Passkeys, no passwords.** They resist phishing.
- **No public sign-up for the admin.** Invite links work once, for 7 days.
- **Sessions** last 30 days, and you can end them everywhere at once.
- **Sensitive changes** [ask for your passkey again](/guides/people-and-sign-in#when-you-re-asked-to-confirm-it-s-you), so a stolen session alone isn't enough.
- **Only hashes** of session tokens and invite links are stored.
- **Preview links** stop after a day, or a week when Claude made them, and when their maker can no longer open the draft.
- **Images and PDFs** are private until a live page uses them. What a file is comes from its contents, not its name.

## Permissions

One set of rules covers people, Claude, plugins and keys. It's checked in one place, the only part of the code that talks to the database.

- **Closed until opened**, also for content types you add later.
- **Permissions only add**, so there's no order to get wrong. [Make a role](/guides/roles-and-teams#make-a-role).
- **[Sensitive fields](/guides/content-types#keep-a-field-private)** never reach visitors, themes or search.
- **A key or Claude** can't do more than the person it works for, and Claude can't delete.
- **Nobody can make someone an owner**, and a restore can't bring back someone you removed.

## On the web

- **The admin** runs only scripts from your own site, and can't be put in a frame.
- **Public pages** refuse scripts from themes and plugins, and other sites can't show them in a frame. [Interactive parts](/docs/interactive-parts) run in a frame of their own, where they can't act as you or read cookies.
- **Only https.** When your site's address starts with `https://`, it tells browsers to use only https with it for a year, so nobody in between can switch a visit to plain http. Your subdomains are left alone, since some may not have https.
- **Links in text** allow only safe kinds, such as `https` and `mailto`.
- **Uploads** are checked by their bytes, not their names. SVG isn't accepted.

> What visitors type into an interactive part is in the theme's hands, so choose themes you trust.

## Outbound requests

Your site contacts others only when you ask it to:

| What | How it's limited |
|---|---|
| The WordPress importer | Public addresses only, checked again after a redirect |
| [Webhooks](/docs/webhooks) | Signed, `https` only, no redirects. They say what happened, never what you wrote |
| [Email](/guides/email) | An encrypted connection, or not at all. The password is stored encrypted |
| [Backups off the server](/guides/backups#keep-a-copy-off-the-server) | Locked first, with a key that can only lock |
| [Plugins and themes](/guides/plugins) from npm, and updates | Only `registry.npmjs.org`, and only what npm signed |
| A plugin's own service | Only the exact address you approved. The site adds your key, so the plugin never has it |

> **What no sandbox can stop:** a plugin can send what it may read to a service it may contact. The approval page lists both.

## Comments

Every comment is treated as hostile. It's plain text, its web addresses aren't links, and posting takes a confirmed email address. Claude and API keys can't read comments, since one could hold instructions aimed at them.

## Privacy

There's no telemetry. Visitors get no cookies until they sign in or press something like a heart.

**Site health → Privacy** lists what the site keeps about people, why, and for how long. It can also start a privacy notice for you. That's a draft, not legal advice, so check it against the laws that apply to you.

## Logs

The server writes a line for each request and each entry in the activity log, on standard error.

```bash
CONTENTFLURRY_LOG_FORMAT=json     # one JSON object per line. Or: pretty
NO_COLOR=1                        # no colors in a terminal
```

- **Each request has an id**, also in the `X-Request-Id` header, so you can trace a report from start to finish.
- **Hidden before writing:** secrets, tokens, cookies, email addresses and the query of an address.
- **People appear by id**, because logs often end up where erasing someone can't reach.

Your host may keep an access log of its own. Ask what it holds, and for how long.

### When something changes the activity log

Each entry has a seal that depends on the one before it and on your site's secret. If an entry is changed, added or taken out, **Home** says so. It can also happen after you change the secret.

Someone with both the database and the secret could make seals that fit. Against that, collect your server's log somewhere else.

### Who sees an error's details

| Who | What they see |
|---|---|
| Visitors, staff and Claude | A plain message, and a reference number |
| People who manage plugins and themes | Also the plugin's or theme's own message |
| The owner, in **Site health → Errors** | The details of recent errors |
| Anyone who can read the server log | Everything |

Search for the reference in **Site health → Errors** or in the log. For a live site, use `start` and never `dev`, which shows details in the browser.

## If you find a problem

[Tell us privately on GitHub](https://github.com/codingfriend1/contentflurry/security/advisories/new), so it can be fixed before others know. The [security policy](https://github.com/codingfriend1/contentflurry/blob/main/SECURITY.md) says what to send.

## What to expect today

ContentFlurry is young. We test it ourselves, also by trying to break in, but nobody else has checked it yet. Until someone has, use it for trying things out, not for a site where a break-in would hurt. It comes [as is](/disclaimer), without warranty.
