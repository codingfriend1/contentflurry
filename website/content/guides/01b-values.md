---
title: Our values
section: Why ContentFlurry
order: 2
summary: The ten aims behind our design choices, and how we'd know we missed one.
---
This is what we aim for. When a design choice conflicts with a value, we change the choice, or write down why not in the project's decision log. Each value comes with a test: the sign that we've missed it. They're goals for the project, not guarantees to you ([more about that](/disclaimer)).

## 1. You own it

Open source, self-hosted, with no account needed with us or anyone. Your content, images, settings and structure can be exported in open formats.

*We missed it if* a feature needs our servers, or an export loses data.

## 2. Runs anywhere cheap

The reference setup is one small server with SQLite. A CDN makes it faster but is never required. Or export it as plain files and host it for free.

*We missed it if* installing needs Redis, Kubernetes, a particular cloud, or more than 1 GB of memory.

## 3. Safe by default

Plugins and themes run in a sandbox with permissions you approve. Risky work (sign-in, permissions, caching, keeping people's data apart) lives in a small, trusted core.

*We missed it if* a plugin can read or change data it didn't ask for, or one person's data shows up in a page cached for everyone.

## 4. Calm, honest UX

One place for each setting. Previews match the live site. Nothing goes live by accident. No notification spam.

*We missed it if* someone can't predict what a button will do.

## 5. Structured, portable content

Content is typed data, not HTML. The same content feeds pages, feeds, APIs and AI.

*We missed it if* content can only be read by rendering it.

## 6. Easy first step, high ceiling

A single file is a complete plugin. A settings file and a folder are a complete site. More power is there when you need it, clearly labeled.

*We missed it if* "hello world" needs more than one file or more than a minute.

## 7. Accessible to everyone

The admin and the built-in themes aim for WCAG 2.2 AA, and every admin task works with a keyboard alone.

*We missed it if* any admin task needs a mouse.

## 8. AI under the same rules as people

AI agents get their own accounts, permissions and activity history, exactly like people. They propose; people approve.

*We missed it if* an agent can do something a person with the same role couldn't.

## 9. A boring, stable core

A small core, versioned APIs, and slow, careful change, so plugin and theme authors don't have to rewrite their work every release.

*We missed it if* plugin authors have to rewrite code for each major version.

## 10. Private by default

No telemetry. No requests to other companies from the admin or the public site: fonts are hosted with your site, and there are no remote scripts. No tracking of visitors unless the owner adds it.

*We missed it if* the admin loads a font from Google.

## What we don't plan to build

- **Running WordPress plugins or themes.** We import WordPress content and help port plugins; we don't run PHP.
- **A free-form page builder.** Layout comes from themes and structured blocks, so sites stay accessible and work on phones.
- **A hosted-only product.** If a hosted version ever exists, we mean to keep self-hosting first-class.
