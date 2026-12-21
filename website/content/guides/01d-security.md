---
title: Security
section: Concepts
order: 5
summary: Plugins ask first, nobody shares a password, and mistakes can be undone.
---
## Plugins run in a sandbox

Patchstack, a security company, counted 11,334 new vulnerabilities in WordPress and its plugins and themes in 2025. [91% were in plugins](https://patchstack.com/whitepaper/state-of-wordpress-security-in-2026/).

Here, a plugin gets no files, network or passwords. It asks for what it needs, in plain words:

![A plugin's page before it's approved, with a list of what it asks to do.](../images/approve-a-plugin.png)

## Signing in without a password

Your team uses passkeys: a fingerprint, a face or a PIN. They resist phishing, and there's no password to reuse or leak.

## One gatekeeper

People, Claude, plugins and other apps all go through the same check. Everything is closed until a role opens it, down to single fields.

## Mistakes can be undone

- **Claude starts with drafts.** You publish.
- **Updates make a backup first**, check a few pages, and go back if the check fails.
- **An activity log** says who did what, and shows when someone tampered with it.

## What to expect today

This is how it's designed to work. No software is free of mistakes, and **nobody outside the project has checked ours yet**. Don't use it where a break-in would hurt.

[Security in detail](/guides/security-in-detail) · [Report a problem privately](https://github.com/codingfriend1/contentflurry/security/advisories/new)
