---
title: Email
section: Manage your site
order: 7
summary: Let your site send invites, sign-in codes and new posts from an address you already have.
---
Your site works without email. With it, it can:

- send invites and sign-in links
- tell you when something needs you
- email new posts to [subscribers](/guides/subscribers)
- let [members](/guides/members) and [staff](/guides/people-and-sign-in#signing-in-by-email-if-you-want-it) sign in by email

## Set it up

Open **Settings → Email** and choose **Set up email**. What to type as the password depends on your provider:

| Your address is with | The password |
|---|---|
| Gmail or Google Workspace | An [app password](https://myaccount.google.com/apppasswords). Turn on 2-Step Verification first |
| iCloud Mail | An app-specific password, from [your Apple Account](https://account.apple.com) under Sign-In and Security |
| Fastmail | An app password, from its settings under Privacy & Security |
| Hostinger Email | The mailbox's own password, not your Hostinger account's |
| Another provider | Choose **Another provider**, and look for "SMTP" in its help |

Choose **Save and send a test**. If it doesn't work, the page says why.

> Outlook.com and Hotmail addresses can't be used. They no longer let other apps sign in with a password.

## Choose what it tells you

Tick what you want to hear about:

- a draft is waiting for you
- a plugin has a message, such as from the contact form
- a [comment](/guides/comments) is waiting
- someone gets access
- something stops working, such as the daily backup

Things that happen within five minutes of a message arrive together in the next one.

## Email an invite

**Invite someone** now has a box for their address. It's used for that one message and isn't kept.

## Keeping messages out of spam

With an address at a large provider, such as Gmail, this is already done.

With your own domain, add two records to its settings: **SPF** and **DKIM**. They show that a message really comes from you. Your mail provider's help has the exact values. A third, **DMARC**, tells others what to do with fakes.

## How your password is kept

- **Encrypted** with your site's secret, which isn't in the database or in backups.
- **Never shown again**, not even to you.
- **Sent only to the server you typed it for**, over an encrypted connection or not at all.

If you change your site's secret, type the password again.

Messages have no tracking. They do pass through your mail provider and the other person's, as all email does.

## Turn it off

Choose **Settings → Email → Turn email off**. This deletes the saved account, what's still waiting, and the addresses staff sign in with. Turn off members and subscribers first, because they need it.
