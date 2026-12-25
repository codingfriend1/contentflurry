---
title: Members
section: Manage your site
order: 4
summary: Give visitors an account, and keep pages just for them.
---
Members are visitors with an account on your public site. They can never open the admin.

Your site keeps one personal detail about them: their email address. There are no passwords.

## Turn it on

1. [Set up email](/guides/email).
2. Open **Audience → Members**.
3. Choose **who can join**: anyone, or only people you add.
4. Choose **how long to wait** before you can help someone who [lost their passkey](#when-a-member-loses-their-passkey). Three days is a good start.
5. Choose **where their replies go**. Use a mailbox someone reads.

The built-in themes now show a **Sign in** link. With another theme, add a link to `/account` to a menu.

## Keep a page for members

Open the page, go to **Status**, and under **Who can open it** choose **Only members**. Visitors are asked to sign in first.

The page is left out of lists, search, the sitemap and the feed. Its images open for members only.

> **Good to know**
>
> - **If anyone can join, anyone can read it.** For a chosen group, choose **Only people you add**.
> - **The address isn't secret.** Someone who guesses it learns that a page is there.
> - **A menu you made by hand** still shows its name.
> - **Copies** that people or search engines already have stay out there.

Staff and Claude can open these pages. Plugins and other tools can't, unless you let them see drafts.

## Keep a page for a group

A group is some of your members, such as supporters or people on a course.

1. Make one under **Audience → Groups**.
2. Add people by their email address, until a date or without an end.
3. On the page, choose **Only members**, then **Supporters only** under **Which members**.

Other members are told who the page is for, with a link to join if the group has one. A plugin can fill a group by itself, such as with whoever gives each month.

## How members sign in

- **By email:** they get a code and a **Sign in** button. Either works once, for 10 minutes.
- **With a passkey:** their face, fingerprint or device PIN. They're offered one the first time they sign in.

The page says the same whoever asks, so nobody can find out who has an account.

## What members can do themselves

At `/account`, they can:

- change their email address
- add, rename and remove passkeys
- turn off signing in by email
- sign out everywhere else
- download everything your site keeps about them
- delete their account

Sensitive changes ask them to confirm it's them, and they get an email about each one.

## When a member loses their passkey

This is only for members who turned off signing in by email. Everyone else just signs in by email.

1. They ask to sign in, and press **I lost my passkey** in the email. If they reply instead, open their page and choose **Start the wait**.
2. Write to them, and ask something only they would know.
3. When the wait is over, choose **Let them sign in by email**, or **Refuse**.

**Why wait?** The request may come from someone who got into their mailbox. The wait gives the real owner time to stop it, so nobody can skip it, not even you.

## Look after members

Choose someone under **Audience → Members** to remove a passkey, sign them out, ban them, download their data or delete their account. They get an email about each change.

To give someone this job, [make a role](/guides/roles-and-teams#make-a-role) with **Look after members of the public site**, and **Make and change groups of members** if they should do that too. Who's in a group is about members, so only the first one shows it. Claude, plugins and other tools can never see or change members.

## What's kept about members

- Their email address, when they joined, and whether they're banned
- The public half of each passkey, and its name
- Their [comments](/guides/comments#what-s-kept), if you use those
- Where they're signed in, for 30 days, without the internet address
- What a plugin keeps about them, such as orders, and their groups

**Site health → Privacy** lists all of it.

### Orders and the law

When you delete a member, their details come out of their orders, and the rest stays for your books. Some details, such as the name on an invoice, may have to stay for a number of years.

Choose where your business keeps its books under **Site health → Privacy**. It fills in that place's years, with a link to the rule. Change them if the law changes.

> These years are a starting point, not legal or tax advice. Check them with your accountant.

The same card takes out a guest's details by their email address.

### Backups

Restoring a backup leaves your members as they are now, so nobody you deleted or banned comes back. On a new server with no members yet, the backup brings them back.

## Turn it off

Choose **Audience → Members → Settings → Turn members off**. Everyone is signed out, and pages for members stay closed. Accounts are kept until you delete them.
