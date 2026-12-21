---
title: Staff and sign-in
section: Manage your site
order: 2
summary: Invite people who help run your site, and stop access quickly when you need to.
---
Staff are the people who can open your admin. Visitors with an account are [members](/guides/members).

## Invite someone

1. Go to **Staff** and choose **Invite someone**.
2. Type a name you'll recognize them by, and pick a role. The page shows what they'll be able to do.
3. Send them the link, or have your site [email it](/guides/email). It works once, for 7 days.

They open it, add a passkey, and they're in. [What each role can do](/guides/roles-and-teams).

## Sign in

People sign in with a **passkey**: Face ID, Touch ID, Windows Hello, a phone or a security key with a PIN. There's no password to forget or leak. Add one for each device under **Your account** (your initials at the top).

### Signing in by email, if you want it

It's off until you turn it on:

1. [Set up email](/guides/email).
2. Go to **Settings → Email → Change** and tick **Let people who run the site sign in by email**.
3. Each person adds their address under **Your account**.

They get a code and a **Sign in** button. Either works once, for 10 minutes.

> **Keep a passkey too.** A mailbox is easier to break into, so sensitive changes still need the passkey.

## See what someone can do

Choose anyone under **Staff**. Their page lists what they can do, where that comes from, and where they're signed in.

| To | Do this |
|---|---|
| Change it | **Change access**, then tick roles and teams |
| End it on a day | Set **Last day of access**. They can work until the end of that day |
| Stop them right away | **Pause**. It signs them out everywhere, and what they scheduled stays a draft |
| Sign them out | **Sign out everywhere** on their page |
| Take them off | **Remove**. What they wrote stays |

Every few months, open **Staff → Access review**. It points out who hasn't been active for 90 days, has no role, or is about to lose access.

## When you're asked to confirm it's you

Some changes are what an attacker would want most. Before those, ContentFlurry asks for your passkey, unless you used it in the last five minutes:

- giving someone access, or changing people and roles
- downloading or erasing someone's data
- changing what Claude may do
- approving a plugin
- restoring a backup

Pausing someone, signing them out and turning off a plugin never ask, so you can act fast.

**Add your own** under **Staff → Roles → Actions that ask for a passkey**, such as publishing or switching the theme. Claude and plugins can't do those at all, since nobody is there to confirm.

## Lost passkey

- **Someone else:** check that it's really them. Then open their page under **Staff** and make a new sign-in link.
- **You, the owner:** run this in the site's folder, on the computer that runs it:

```bash
npx contentflurry setup-link
```

## The name visitors see

Until you choose a name, your posts say your role, such as "By Editor". To change that, fill in **Public name** under **Your account**. It also shows on your replies to [comments](/guides/comments).

What Claude or a tool makes for you is yours too.

**To change who a post is by**, open **Details → People** in the editor. For many at once, tick them in the list and choose **Change the author**. Only the owner and managers can.

## Download or erase someone's data

Everyone can download what the site holds about them, from their account page. The owner and managers can do it for others.

To erase someone:

1. Remove them. They're now under **Removed** in **Staff**.
2. Choose **Erase their data**.
3. Say what happens to their work: delete it, or leave it as it is.

Their name, passkeys, sign-ins and addresses are deleted. The activity log then calls them something like "Former member 1". This can't be undone.

> **Two things are left to you:** their name where someone typed it into a page, and backups you made by hand. Automatic backups with their data are gone after about five weeks.
