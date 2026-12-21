---
title: Email
section: Manage your site
order: 6
summary: Connect a mail account so your site can send invites and tell you when something needs you.
---
Your site works without email. Connect a mail account and it can do more:

- **Send invites and sign-in links** straight to the person, instead of you copying the link.
- **Tell you when something needs you**, so you don't have to keep checking.
- **Send your new posts to [subscribers](/guides/subscribers)** who asked for them.
- **Let members sign in by email**, if you [give visitors an account](/guides/members).
- **Let people who run the site sign in by email** as well as with a passkey, if you [turn that on](/guides/people-and-sign-in#signing-in-by-email-if-you-want-it).

It sends through an address you already have, the way a mail app does. There's no service to sign up for, and ContentFlurry never sees your mail.

## Set it up

Open **Settings → Email** and choose **Set up email**. You'll confirm it's you with your passkey first, because this page holds a password.

| Your address is with | What to type as the password |
|---|---|
| Gmail or Google Workspace | An [app password](https://myaccount.google.com/apppasswords). Turn on 2-Step Verification first |
| iCloud Mail | An app-specific password, from [your Apple Account](https://account.apple.com) under Sign-In and Security |
| Fastmail | An app password, from its settings under Privacy & Security |
| Hostinger Email | The mailbox's own password, not the one for your Hostinger account |
| Another provider | Choose **Another provider** and copy the server, port and user name from its help. Look for “SMTP” |

An app password is a separate password that you can cancel at any time without changing your real one. Outlook.com and Hotmail addresses can't be used, because they no longer let other apps sign in with a password.

Choose **Save and send a test**. If the test doesn't work, the page says why.

## What it tells you

Tick what you want to hear about:

- **A draft is waiting for you**, from Claude, a tool, a plugin or someone who can't publish.
- **A plugin has a message for you**, such as a message from the contact form. Only plugins you've allowed to email you can, and only you: a plugin can't choose who gets its message.
- **A comment is waiting for you.** Added for you when you turn on [comments](/guides/comments).
- **Someone gets access:** they join, or someone makes them a new sign-in link. If you didn't expect it, you'll know right away.
- **Something stops working:** the daily backup, a webhook, or a plugin.

After one message goes out, anything else in the next five minutes waits and arrives as one email.

If your provider is down, your site tries again for up to three days, and Home says that email isn't going out.

## Email an invite

Once email is on, **Invite someone** has a box for their address. Leave it empty to send the link yourself, as before. The same box is on each person's page for a new sign-in link.

The address is used for that one message and isn't kept, not even in the activity log. You always see the link as well, in case the message goes astray.

## Keeping messages out of spam

If you use an address at a large provider, such as Gmail, this is already done. If you send from your own domain, your mail provider has to be listed in the domain's settings with two records, called **SPF** and **DKIM**. They prove that a message really comes from you, and large providers expect at least one of them. Your provider's help has the exact values. Adding a third, **DMARC**, tells others what to do with fakes.

## How your password is kept

- It's locked with your site's secret, which isn't in the database or in backups. Someone with only a copy of the database can't read it.
- It's never shown again, not even to you.
- It goes only to the mail server you typed it for. If anyone changes the server or the user name, they have to type the password again.
- The connection is always encrypted. If a server can't do that, nothing is sent.

If you change your site's secret, type the mail password again. Restoring a backup leaves your email settings as they are now.

Messages carry no tracking and load nothing from anywhere, so your site can't tell whether one was opened. They do pass through your mail provider and the other person's, as all email does.

## Turn it off

**Settings → Email → Turn email off** deletes the saved account, anything still waiting, and the addresses people added to sign in with. You go back to copying links. If your site has members or subscribers, turn those off first, because they need it.
