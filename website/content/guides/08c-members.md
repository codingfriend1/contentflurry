---
title: Members
section: Use your site
order: 14
summary: Give visitors an account on your site, with no passwords and as little personal information as possible.
---
Members are visitors with an account on your public site. They're separate from the people under **People**, who help run it: a member can never open the admin.

Your site keeps one personal detail about a member, their email address. It never asks for a name or a password.

> Members are newer than version 0.1.0 on npm. If **People** has no **Members** page, it'll arrive with the next release.

## Turn it on

Members get their sign-in codes by email, so [set up email](/guides/email) first. Then open **People → Members** and choose:

- **Who can join.** Anyone with an email address, or only people you add. If it's only people you add, they get an email telling them how to sign in, and their address is deleted after 30 days if they never do.
- **How long to wait** before you can help someone who lost their passkey. Three days is a good start. [Why there's a wait](#when-a-member-loses-their-passkey).
- **Where their replies go.** Members can answer the emails they get, so use a mailbox someone reads.

Members sign in at `/account/sign-in` on your site. Add that link to a menu.

## How members sign in

Everyone sees the same page with two choices:

- **Email me a code.** They type in their address and get an 8-digit code. It works once, for 10 minutes, and only in the browser that asked for it.
- **Use a passkey.** Their face, fingerprint or device PIN. The first time they sign in with a code, they're offered a passkey for next time.

The page gives the same answer whoever asks, so nobody can use it to find out who has an account.

## What members can do themselves

On their account page, at `/account`, members can:

- change their email address, with a code sent to the new one. The old address is told
- add, rename and remove passkeys
- turn off codes by email, so only a passkey lets them in
- see where they're signed in, and sign out everywhere else
- download everything your site keeps about them
- delete their account, right away

Anything sensitive asks them to confirm it's them first, and they get an email about each change.

## When a member loses their passkey

A member who turned codes off is safer: someone who gets into their mailbox can't get into their account. But if they lose their passkeys, they need you.

1. They ask for a code as usual. The page looks the same, but the email has no code. It has a button, **I lost my passkey**. They can also reply to the email.
2. The button starts the wait. They get an email about it, and so do you if you chose **Someone gets access** under **Settings → Email**. If they replied instead, open their page under **Members** and choose **Start the wait**.
3. Write to them and check that it's really them. Ask something only they would know.
4. When the wait is over, choose **Let them use codes again**, or **Refuse**.

The wait is there because the request may come from someone who got into their mailbox. It gives the real owner time to see the email and stop it. Signing in with the passkey stops it too. Nobody can skip the wait, not even you.

## Look after members

Choose someone under **People → Members** to:

- remove a passkey, such as one on a stolen phone
- sign them out everywhere
- ban them, or lift the ban. A banned address can't sign in or join again
- download their data
- delete their account. If they were banned, that's forgotten too

They get an email about each change you make.

You can give this job to someone else without letting them run the site. Under **People → Roles**, make a role with **Look after members of the public site** and nothing else. Claude, plugins and other tools can never see or change members.

## What's kept about members

- Their email address, when they joined, and whether they're banned.
- The public half of each passkey, and the name they gave it.
- Where they're signed in, for 30 days: the kind of browser and device, never the internet address.

The activity log says that a member did something, but never who by name or address. **Settings → Privacy** lists all of this, and its ready-made privacy notice covers it.

Backups hold members too. Restoring one leaves your members as they are now, so nobody you deleted or banned comes back. On a new server with no members yet, the backup brings them back, and they sign in again.

## Turn it off

**People → Members → Settings → Turn members off** signs everyone out. Their accounts are kept until you delete them or turn members on again.
