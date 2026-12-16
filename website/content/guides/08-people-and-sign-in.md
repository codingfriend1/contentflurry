---
title: People and sign-in
section: Use your site
order: 13
summary: Passkeys, invitations, roles and getting back in.
---
## Passkeys, not passwords

People sign in with a passkey: Face ID, Touch ID, Windows Hello, a phone or a security key. There are no passwords to forget or leak, and no email setup is needed. Add a passkey for each device on your account page (click your avatar). Every sign-in checks your face, fingerprint or device PIN as well as the device itself, so a passkey counts as two factors. A security key with no PIN or fingerprint set up won't be accepted.

## Inviting someone

Go to **People**, choose **Invite someone**, type something that identifies them (a name, username or email; nothing is checked) and pick a role. As you pick, the page shows what they'll be able to do. Copy the one-time link and send it to them however you like, or have your site [email it](/guides/email). It works once, for 7 days. When they open it, they add a passkey and they're in.

### One page for each person

Choose anyone under **People** to see everything about them in one place: what they can do with each kind of content, where that comes from, which devices they're signed in on, and how to pause or remove them. The same table is used everywhere. A full circle means everyone's items, a half circle means their own (and sometimes ones shared with them), and a dash means no.

To change it, choose **Change access**. The table updates as you tick roles and groups, before you save.

### Access that ends

When someone is only here for a while, such as a freelancer, set their **Last day of access** when you invite them or later under **Change access**. They can work until the end of that day where your site runs. After it they can't sign in, and their preview links and anything Claude was doing for them stop too. Nothing has to run at midnight: the date is checked each time they do something. To let them back in, choose a later date. Their roles and work are still there.

### Pausing someone

**Pause** stops someone straight away and signs them out everywhere. Use it when a device is lost, when something looks wrong, or when someone is on leave. It never asks for your passkey, so you can act fast. **Let them back in** does ask, because that gives access. They get the same roles back and sign in again.

While someone is paused, nothing they scheduled is published. If it comes due, it stays a draft. Invites and sign-in links they made stop working as well, so someone who got into an admin's account can't leave a way back in.

### Checking who still needs access

**People → Access review** lists everyone who can get in and when the site last saw them. It points out anyone who hasn't been active for 90 days, has no role, or whose access ends within 30 days. Go through it every few months, then choose **I've checked everyone** to note the date. It uses the sign-ins and activity your site keeps anyway, so it collects nothing new.

### When you're asked to confirm it's you

Giving someone access is the change an attacker would want most, so ContentFlurry asks for your passkey before it, unless you used it in the last five minutes. What you were doing then finishes by itself. It also asks before changing or removing people and roles, downloading or erasing someone's data, changing what Claude may do, approving a plugin and restoring a backup.

Pausing someone, signing them out and turning a plugin off never ask, so you can stop trouble quickly. If you have no passkey yet, sign in again with a new link instead.

You can add more. Under **People → Roles → Actions that ask for a passkey**, tick what else should ask: publishing or deleting any kind of content, changing the design or site settings, or switching the theme. Publishing includes unpublishing and scheduling.

Claude and plugins can't do anything you tick, even if you let them publish, because nobody is there to confirm. Their work waits as a draft. The actions that always ask can't be turned off.

## Roles

| Role | Can |
|---|---|
| Owner | Everything. There's one owner. |
| Admin | Everything except changing the owner; can manage people |
| Editor | Write, edit and publish anyone's content, manage menus and media |
| Author | Write, publish and delete their own content; edit and publish what's shared with them |
| Contributor | Write drafts, and edit what's shared with them, for someone else to publish |
| Viewer | Read everything, including drafts, without changing anything |

### Several roles and groups

Someone can have several roles. They can do everything any of them allows, because roles only ever add. If Sam is a contributor and also has your Page publisher role, Sam drafts posts for someone else to publish and publishes pages.

When several people do the same work, make a group under **People → Groups**. Give it one or more roles and tick who's in it. Change the group's roles and everyone in it changes with it, straight away. People keep their own roles too, and can be in several groups. A group can't be inside another group, so it's always clear who's in it.

- **Leaving** a group takes away what it gave. Someone left with no role can sign in but can't do anything.
- **Only the owner** can make a group of admins, or change who's in it.
- **Inviting** someone can put them in a group from the start.
- **People → Check access** shows what someone can do with an item, and which role allows it.

### Your own roles

When someone needs something in between, go to **People → Roles** and choose **Make a role**. Start from nothing, or from a role that's close. Then make two choices for each kind of content (pages, posts, menus, and any types your site adds): how far they go, from seeing drafts to writing, publishing and deleting, and whose items it covers. Each step includes the ones before it. These choices cover every field, with no conditions. To open less than that, choose **Only some items or fields** in the same menu. If neither fits, choose **Set each one myself**. You can also let them upload images, or manage redirects.

**Shared with them** lets people work on an item together without opening up everyone's. Every kind of content has a **Shared with** field, under **Details** for posts and pages. Pick one or more people, and it's saved with the item. You can pick authors, contributors, and anyone whose own role has that choice for that kind of content, and the list says what it lets them do. Only the person who made the item, or someone who can write everyone's, can share it.

Everyone with a role can read the published site. Managing people, plugins, themes, design, site settings, backups and Claude always stays with the owner and admins, so a role can't grant its way to more power. Changes to a role apply to everyone who has it straight away, and a role can only be deleted once no person or group has it.

### Only some items or fields

A role you've made can also open just part of a kind of content, such as the categories and tags of posts but nothing else. On the role's page, set that kind of content to **Only some items or fields** and choose **Choose items and fields**. The page says in words what you've opened as you go.

- **Which ones.** Anyone's, their own and shared, or only their own. Under **Only when**, you can narrow it by what's in a field: it is something, is one of several, is more or less than, before, after or between, or is empty. All the conditions must be true, both before and after a change. For "or", save it, then choose **Add another**.
- **Each field.** Hidden, See or Change. Everything starts hidden, and a field added to your site later stays hidden until you open it. Titles and addresses can always be read, so people can tell items apart.
- **Publishing and deleting.** Off unless you tick them. Someone who can edit only some fields can't publish changes another person has waiting in the others.

Hidden fields also stay out of lists, filters, search, history and previews. They aren't hidden from your website: anything your theme shows on a published page can be seen by everyone.

To let someone pick categories or tags that aren't published yet, set those kinds to **See drafts** and **Everyone's** too.

To give a broad choice as well, such as writing their own posts and also changing the tags on everyone's, open **Combine a choice above with something selective**. Access only adds up. Someone who can already write all posts isn't limited by a selective choice.

### Outside tools

Another app or script can read and write content with a key of its own. Make one under **People → Outside tools**. It stays inside the roles you choose, and can never do more than you can. See [the web API](/guides/web-api).

The same page is where your site can tell a tool when something happens, such as a post going live. See [Webhooks](/guides/webhooks).

### New kinds of content

When your site gets a new kind of content, such as books, only you and admins can work with it at first. Claude can't either. Your Home page asks you to choose: **the usual roles**, or **only roles I choose**, and whether Claude can draft them. Change your mind any time under **People → Roles**. This is about working with the content; anything published can be seen by everyone who can see your site.

### Check what someone can do

Go to **People → Check access**, pick a person, Claude or a role, then an item. You'll see a yes or no for seeing, editing, publishing, deleting and sharing it, each with the reason, and what they can do with each field. Checking changes nothing. You can also start from the item itself: choose **Check who can work on this** on its page.

You can change someone's role, sign them out of every device, or remove them. What they wrote stays.

## Downloading and erasing someone's data

Anyone with an account can download everything the site holds about them from their account page. An owner or admin can do the same for someone else in **People**.

After you remove someone, they're listed under **Removed** in People. **Erase their data** deletes their name, passkeys, sign-ins and addresses; the activity log keeps what happened under a name like "Former member 1". You choose what happens to their work:

- **They asked for it to be deleted, and it's theirs to remove.** The items you leave ticked are deleted for good, with any images they uploaded that nothing else uses. If another page still links to one of them, you're asked to fix that first.
- **They're happy for it to stay**, or **the site holds the rights to it.** It stays as it is.

Your choice is recorded in the activity log. Erasing can't be undone, and Claude can never do it.

Two things are left to you: their name where someone typed it into a page, such as a byline, and backups made by hand before the erase. Old automatic backups are removed over about five weeks. If you restore an older backup, people you erased are erased again.

## Lost passkey

- **Someone else:** once you've checked it's really them, an owner or admin opens their entry in **People** and makes a new sign-in link, or emails them one. They add a new passkey and remove the lost one.
- **You, the owner:** run `npx contentflurry setup-link` in the site's folder, on the computer that runs it.

There's no public sign-up page for the admin, so nobody can claim your site by finding it first. Visitors can have an account of their own on your public site, which never opens the admin: see [Members](/guides/members).

## The name visitors see

Visitors never see the name on your account. To put your name on what you write, open **Your account** (the initials at the top) and fill in **Public name**. It can be your name, a username or an email address.

It shows on posts you made and on your replies to [comments](/guides/comments), also those already there. Leave it empty and your posts don't name you, while replies show your site's name with a badge such as "Author".

If a post has an author chosen in its details, that name shows instead. An imported post never shows the name of whoever ran the import.
