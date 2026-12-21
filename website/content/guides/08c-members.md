---
title: Members
section: Manage your site
order: 3
summary: Give visitors an account and keep pages just for them, with no passwords and as little personal information as possible.
---
Members are visitors with an account on your public site. They're separate from your [staff](/guides/people-and-sign-in), who run it: a member can never open the admin.

Your site keeps one personal detail about a member, their email address. It never asks for a password. If you turn on [comments](/guides/comments), members can also write under your posts, with a name if they want to show one.

## Turn it on

Members can sign in by email, so [set up email](/guides/email) first. Then open **Audience → Members** and choose:

- **Who can join.** Anyone with an email address, or only people you add. If it's only people you add, they get an email telling them how to sign in, and their address is deleted after 30 days if they never do.
- **How long to wait** before you can help someone who lost their passkey. Three days is a good start. [Why there's a wait](#when-a-member-loses-their-passkey).
- **Where their replies go.** Members can answer the emails they get, so use a mailbox someone reads.

The themes that come with ContentFlurry show a **Sign in** link once members are on. With another theme, add a link to `/account` to a menu.

## Keep a page for members

Open a page or post, go to **Status**, and under **Who can open it** choose **Only members**. Visitors who open its address are asked to sign in, and go on to the page when they have.

Once the page is live, the same place has a button that opens it to everyone, or closes it again. That counts at once, even with changes waiting to be published.

### Keep a page for a group, such as Supporters

A group is some of your members: supporters, people on a course, a book club. Make one under **Audience → Groups**, and put people in it by their email address, until a date or without an end. A plugin can have groups too, such as one for whoever gives each month, and puts people in and takes them out by itself.

Once there's a group, **Who can open it** also asks **Which members**: choose **Supporters only**, and only members in that group open the page. Other members are told who the page is for, with a link to the place to join if the group has one.

Each member's page under **Audience → Members** lists their groups, until when, and which plugin put them there. You can take them out or put them in another. Someone who hasn't joined your site yet is in the group once they do. When you delete a member, they leave their groups too. You can delete a group you made once no page is kept for it.

Groups are for members. Staff are in [teams](/guides/people-and-sign-in) instead.

A page for members is left out of everything a visitor can see: lists and menus your theme makes, search, the sitemap, the feed and an exported copy of your site. Images that only such pages use open for members only.

What to know before you rely on it:

- **The address isn't secret.** Someone who guesses it learns that a page is there, though not its title. Keep secrets out of addresses.
- **A menu you made by hand stays as you made it.** If it names the page, visitors see that name.
- **Closing a page can't take back copies** that people or search engines already have.
- **If anyone can join, anyone can read it.** For a chosen group, choose **Only people you add**.

People who help run your site can open these pages, and so can Claude. Claude is told not to repeat them on open pages, and it can never change who opens a page. Plugins and keys for other tools can't read them unless you let them see drafts, and webhooks aren't sent about them.

## How members sign in

Everyone sees the same page with two choices:

- **Sign in by email.** They type in their address and get an email with an 8-digit code and a **Sign in** button. The code goes in the browser that asked. The button works on any device, such as their phone. Either one works once, for 10 minutes.
- **Use a passkey.** Their face, fingerprint or device PIN. The first time they sign in with a code, they're offered a passkey for next time.

The page gives the same answer whoever asks, so nobody can use it to find out who has an account.

## What members can do themselves

On their account page, at `/account`, members can:

- change their email address, with a code sent to the new one. The old address is told
- add, rename and remove passkeys
- turn off signing in by email, so only a passkey lets them in
- see where they're signed in, and sign out everywhere else
- download everything your site keeps about them
- delete their account, right away

Anything sensitive asks them to confirm it's them first, with a passkey or a new code. The button in an email isn't enough for that, because a link is easily passed on. And they get an email about each change.

## When a member loses their passkey

A member who turned off signing in by email is safer: someone who gets into their mailbox can't get into their account. But if they lose their passkeys, they need you.

1. They sign in by email as usual. The page looks the same, but the email has no code. It has a button, **I lost my passkey**. They can also reply to the email.
2. The button starts the wait. They get an email about it, and so do you if you chose **Someone gets access** under **Settings → Email**. If they replied instead, open their page under **Audience → Members** and choose **Start the wait**.
3. Write to them and check that it's really them. Ask something only they would know.
4. When the wait is over, choose **Let them sign in by email**, or **Refuse**.

The wait is there because the request may come from someone who got into their mailbox. It gives the real owner time to see the email and stop it. Signing in with the passkey stops it too. Nobody can skip the wait, not even you.

## Look after members

Choose someone under **Audience → Members** to:

- remove a passkey, such as one on a stolen phone
- sign them out everywhere
- ban them, or lift the ban. A banned address can't sign in or join again
- download their data
- delete their account. If they were banned, that's forgotten too

They get an email about each change you make, and when someone [answers their comment](/guides/comments#when-someone-answers).

You can give this job to someone else without letting them run the site. Under **Staff → Roles**, make a role with **Look after members of the public site** and nothing else. Claude, plugins and other tools can never see or change members.

## What's kept about members

- Their email address, when they joined, and whether they're banned.
- The public half of each passkey, and the name they gave it.
- The [comments](/guides/comments#what-s-kept) they wrote, if you turned those on, and whether they want email about answers.
- Where they're signed in, for 30 days: the kind of browser and device, never the internet address.

- Orders and other records a plugin keeps about them, with the groups they are in and any list of people a plugin has them on, such as a shop's customers. When you delete a member, their details come out of those records and the rest stays for your books: what was bought, when and for how much. Details the law needs on a record, such as a business buyer's name on an invoice, stay until the law no longer needs it. Choose where your business keeps its books under **Site health → Privacy**, which brings that place's years and a link to its rule, and change the years there if the law changes. Those years are a starting point, not legal or tax advice, so check them with your accountant. The same card takes a guest's details out by their email address, for someone who bought something and asked to be forgotten.

The activity log says that a member did something, but never who by name or address. **Site health → Privacy** lists all of this, and its ready-made privacy notice covers it.

Backups hold members too. Restoring one keeps pages closed if only members can open them now. It also leaves your members as they are now, so nobody you deleted or banned comes back. On a new server with no members yet, the backup brings them back, and they sign in again.

## Turn it off

**Audience → Members → Settings → Turn members off** signs everyone out. Their accounts are kept until you delete them or turn members on again. Pages for members stay closed: visitors see the same "not found" page as for an address that doesn't exist.
