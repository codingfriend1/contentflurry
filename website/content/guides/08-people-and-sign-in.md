---
title: People and sign-in
section: Use your site
order: 13
summary: Passkeys, invitations, roles and getting back in.
---
## Passkeys, not passwords

People sign in with a passkey: Face ID, Touch ID, Windows Hello, a phone or a security key. There are no passwords to forget or leak, and no email setup is needed. Add a passkey for each device on your account page (click your avatar). Every sign-in checks your face, fingerprint or device PIN as well as the device itself, so a passkey counts as two factors. A security key with no PIN or fingerprint set up won't be accepted.

### Signing in by email, if you want it

When your site can [send email](/guides/email), people can also sign in with that. It's off until you turn it on: go to **Settings → Email → Change** and tick **Let people who run the site sign in by email**. Each person then adds an address of their own under **Your account**, and types in a code sent there to show it's theirs.

On the sign-in page, they type in that address and get an email with an 8-digit code and a **Sign in** button. The code goes in the browser that asked, and the button works on any device. Either one works once, for 10 minutes.

An email is easier to get hold of than a passkey, so signing in with one doesn't count as [confirming it's you](#when-youre-asked-to-confirm-its-you). Giving someone access, changing a plugin or restoring a backup still needs the passkey. Keep one, and use email for when you don't have it with you.

Your site keeps an address only for someone who adds one, and deletes it when they stop, when they're removed, or when you turn this off. The sign-in page says the same to everyone, so it never shows who runs your site.

## Inviting someone

Go to **People**, choose **Invite someone**, type something that identifies them (a name, username or email; nothing is checked) and pick a role. As you pick, the page shows what they'll be able to do. Copy the one-time link and send it to them however you like, or have your site [email it](/guides/email). It works once, for 7 days. When they open it, they add a passkey and they're in.

### One page for each person

Choose anyone under **People** to see everything about them in one place: what they can do with each kind of content, where that comes from, which devices they're signed in on, and how to pause or remove them. It's a short list in plain words, such as "Write posts they made or that are shared with them." Whatever isn't on the list is closed to them.

To change it, choose **Change access**. The list updates as you tick roles and groups, before you save.

### Access that ends

When someone is only here for a while, such as a freelancer, set their **Last day of access** when you invite them or later under **Change access**. They can work until the end of that day where your site runs. After it they can't sign in, and their preview links and anything Claude was doing for them stop too. Nothing has to run at midnight: the date is checked each time they do something. To let them back in, choose a later date. Their roles and work are still there.

### Pausing someone

**Pause** stops someone straight away and signs them out everywhere. Use it when a device is lost, when something looks wrong, or when someone is on leave. It never asks for your passkey, so you can act fast. **Let them back in** does ask, because that gives access. They get the same roles back and sign in again.

While someone is paused, nothing they scheduled is published. If it comes due, it stays a draft. Invites and sign-in links they made stop working as well, so someone who got into a manager's account can't leave a way back in.

### Checking who still needs access

**People → Access review** lists everyone who can get in and when the site last saw them. It points out anyone who hasn't been active for 90 days, has no role, or whose access ends within 30 days. Go through it every few months, then choose **I've checked everyone** to note the date. It uses the sign-ins and activity your site keeps anyway, so it collects nothing new.

### When you're asked to confirm it's you

Giving someone access is the change an attacker would want most, so ContentFlurry asks for your passkey before it, unless you used it in the last five minutes. What you were doing then finishes by itself. It also asks before changing or removing people and roles, downloading or erasing someone's data, changing what Claude may do, approving a plugin and restoring a backup.

Pausing someone, signing them out and turning a plugin off never ask, so you can stop trouble quickly. If you have no passkey yet, sign in again with a new link instead.

You can add more. Under **People → Roles → Actions that ask for a passkey**, tick what else should ask: publishing or deleting any kind of content, changing the design or site settings, or switching the theme. Publishing includes unpublishing and scheduling.

Claude and plugins can't do anything you tick, even if you let them publish, because nobody is there to confirm. Their work waits as a draft. The actions that always ask can't be turned off.

## Roles

A role is a list of permissions, and each one opens something. Everything else stays closed, so nobody can do something because you forgot to forbid it. A new site starts with these:

| Role | Opens |
|---|---|
| Owner | Everything. There's one owner. |
| Manager | Everything except the owner's account |
| Editor | Writing, publishing and deleting posts, pages, categories and tags; images, comments and redirects |
| Writer | Writing their own posts, and ones shared with them, for someone else to publish; adding images |
| Designer | The theme, its settings, menus, and adding images |
| Community | Members and comments |
| Reviewer | Reading drafts of posts and pages, without changing anything |
| Claude | What Claude can do. [More about that](/guides/claude-desktop#limit-what-claude-can-reach) |

Owner and Manager never change. The others are only a start: change them, remove them, or add your own.

### Several roles and groups

Someone can have several roles. They can do everything any of them allows, because roles only ever add. If Sam is a writer and also has your Page publisher role, Sam drafts posts for someone else to publish and publishes pages.

When several people do the same work, make a group under **People → Groups**. Give it one or more roles and tick who's in it. Change the group's roles and everyone in it changes with it, straight away. People keep their own roles too, and can be in several groups. A group can't be inside another group, so it's always clear who's in it.

- **Leaving** a group takes away what it gave. Someone left with no role can sign in but can't do anything.
- **Only the owner** can make a group of managers, or change who's in it.
- **Inviting** someone can put them in a group from the start.
- **People → Check access** shows what someone can do with an item, and which role allows it.

### Your own roles

Go to **People → Roles** and choose **Make a role**. Start from nothing, or from a role that's close. Then choose **Add a permission**. Each one answers the same questions:

1. **Which content.** One or more kinds, such as posts and pages.
2. **What they can do.** See, create, write, delete or share them. Writing includes seeing.
3. **Which fields.** Every field, or only the ones you tick. Then a field added to your site later stays closed until you tick it. **Published** is a field of its own: whoever can write it can put something live or take it down. "Every field" never includes it, so publishing is always your choice.
4. **Whose.** Anyone's, only their own, their own and what's shared with them, or what people in a group made.
5. **When.** Always, only what is or isn't live, or only when a field is something. All the conditions must be true, both before and after a change.

The page says it back in plain words as you go, such as "Write posts, only when it isn't live, only these fields: Categories and Tags."

Permissions only add to each other, and none takes away what another opens. So for "or", add a second one. Below them, tick what else the role opens, such as images, comments or the theme.

People, plugins, site settings, addresses, backups and raw HTML blocks always stay with the owner and managers, so a role can't grant its way to more power. A change applies to everyone with the role straight away, and you can only delete a role once nobody has it.

### Only some fields

To tick fields or add conditions, start with one kind of content, because those belong to that kind. Titles and addresses always show, so people can tell items apart.

To let someone see a whole post but change only its tags, add two permissions: one that sees posts with every field, and one that writes posts with only **Tags** ticked.

Closed fields also stay out of lists, filters, search, history and previews, and someone can't publish changes another person has waiting in a field they can't change. They aren't hidden from your website: anything your theme shows on a published page can be seen by everyone.

### What a team or region made

Every group has a kind, such as team or region. Type your own if you need another. Then a permission can open what people in a group made: choose **What people in a group made** under **Whose**.

- **Two groups of one kind** means either of them.
- **Groups of two kinds**, such as a team and a region, means whoever made it is in both.
- **Their own items aren't added by themselves.** Add another permission for those.
- **When someone leaves the group**, what they made leaves with them.
- **Renaming a group** updates the roles that name it. Deleting one removes those permissions.

### Sharing one item

Every kind of content has a **Shared with** field, under **Details** for posts and pages. Pick one or more people to work on that item with you. It lists people whose role opens what's shared with them, such as writers, and says what it lets them do. To share an item, a role has to open **Share** for it. Writers can share their own posts and Editors can share any.

### Outside tools

Another app or script can read and write content with a key of its own. Make one under **People → Outside tools**. It stays inside the roles you choose, and can never do more than you can. See [the web API](/guides/web-api).

The same page is where your site can tell a tool when something happens, such as a post going live. See [Webhooks](/guides/webhooks).

### New kinds of content

When your site gets a new kind of content, such as books, it's closed: only you and managers can work with it, and Claude can't either. **People → Roles** lists it under **Closed for now**. Choose **Choose who** next to it, then **The same people as** posts, or go role by role. This is about working with the content. Anything published can be seen by everyone who can see your site.

### Check what someone can do

Go to **People → Check access**, pick a person, Claude or a role, then an item. You'll see a yes or no for seeing, editing, publishing, deleting and sharing it, each with the reason, and what they can do with each field. Checking changes nothing. You can also start from the item itself: choose **Check who can work on this** on its page.

You can change someone's role, sign them out of every device, or remove them. What they wrote stays.

## Downloading and erasing someone's data

Anyone with an account can download everything the site holds about them from their account page. The owner or a manager can do the same for someone else in **People**.

After you remove someone, they're listed under **Removed** in People. **Erase their data** deletes their name, passkeys, sign-ins and addresses; the activity log keeps what happened under a name like "Former member 1". You choose what happens to their work:

- **They asked for it to be deleted, and it's theirs to remove.** The items you leave ticked are deleted for good, with any images they uploaded that nothing else uses. If another page still links to one of them, you're asked to fix that first.
- **They're happy for it to stay**, or **the site holds the rights to it.** It stays as it is.

Your choice is recorded in the activity log. Erasing can't be undone, and Claude can never do it.

Two things are left to you: their name where someone typed it into a page, such as a byline, and backups made by hand before the erase. Old automatic backups are removed over about five weeks. If you restore an older backup, people you erased are erased again.

## Lost passkey

- **Someone else:** once you've checked it's really them, the owner or a manager opens their entry in **People** and makes a new sign-in link, or emails them one. They add a new passkey and remove the lost one.
- **You, the owner:** run `npx contentflurry setup-link` in the site's folder, on the computer that runs it.

There's no public sign-up page for the admin, so nobody can claim your site by finding it first. Visitors can have an account of their own on your public site, which never opens the admin: see [Members](/guides/members).

## The name visitors see

Whoever makes a post is its author. What Claude or a tool makes for you is yours too.

Visitors never see the name on your account. Until you choose a public name, your posts say your role, such as "By Editor". To show your name instead, open **Your account** (the initials at the top) and fill in **Public name**. It can be your name, a username or an email address.

It shows on posts you made and on your replies to [comments](/guides/comments), also those already there. Until you choose one, replies show your site's name with a badge such as "Author".

The owner and managers can change who a post is by, under **Details → People** in the editor. For many at once, tick them in the list and choose **Change the author**. The post is then the new author's own: a role that only opens someone's own work opens it for them, and no longer for who had it before.

If you leave the team, your public name stays on what you wrote, unless your data is erased.

Moving from WordPress? The import asks [who each old author is](/guides/import-from-wordpress#who-wrote-it).
