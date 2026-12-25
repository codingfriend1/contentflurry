---
title: Roles and teams
section: Manage your site
order: 3
summary: Choose what each person can do, down to a single field.
---
A role is a list of permissions, and each one opens something. **Everything else stays closed.**

## The roles you start with

| Role | What it opens |
|---|---|
| Owner | Everything. There's one owner |
| Manager | Everything except the owner's account |
| Editor | Writing, publishing and deleting posts, pages, categories and tags. Images, comments and redirects |
| Writer | Their own posts, and ones shared with them, for someone else to publish. Adding images |
| Designer | The theme, its settings, menus, and adding images |
| Community | Members, their groups, and comments |
| Reviewer | Reading drafts, without changing anything |
| AI helper | What Claude can do. [Limit it](/guides/claude-desktop#limit-what-claude-can-reach) |

Owner and Manager never change. Change the others, remove them, or add your own.

**Someone can have several roles.** They can do everything that any of them opens.

## Visitors

**Visitors** are anyone who opens your site, signed in or not. At first they see everything that's published. On **Staff → Roles**, choose **Visitors** to show them only some kinds of content, such as posts and pages but not lessons. Everyone else, your team and Claude included, sees what visitors see too.

A kind visitors can't see can still be for members or your team, through their roles. Visitors always see the site's name, menus, design and images, since every page shows them, and never see drafts.

## Make a role

Go to **Staff → Roles**, choose **Make a role**, then **Add a permission**. Each one answers five questions:

| | Such as |
|---|---|
| **Which content?** | Posts and pages |
| **What can they do?** | See, create, write, delete or share |
| **Which fields?** | Every field, or only Tags |
| **Whose?** | Anyone's, their own, shared with them, or a team's |
| **When?** | Always, or only while it isn't live |

The page says it back in plain words:

> Write posts, only when it isn't live, only these fields: Categories and Tags.

- **Publishing is always your choice.** "Every field" leaves out **Published**, so tick it for people who may publish.
- **For "or", add a second permission.** None takes away what another opens.
- **A change counts right away** for everyone with the role.

People, plugins, site settings, addresses, backups and HTML blocks always stay with the owner and managers.

### Only some fields

To let someone see a whole post but change only its tags, add two permissions:

1. See posts, every field.
2. Write posts, only **Tags**.

Closed fields stay out of lists, search, history and previews too. Your website is different: what your theme shows on a live page, everyone can see.

### Things to do that aren't content

Some work isn't about content, such as backing up the site. On a role's page, under **What it can do**, choose **Add something it can do**, then say how far it goes: how often, whether they confirm with a passkey first, and who is told. For example: back up the site, at most twice a day for each person.

Restoring a backup and updating ContentFlurry stay with the Owner and Managers.

## Make a team

When several people do the same work, make a team under **Staff → Teams**. Give it roles and tick who's in it.

- **Leaving a team** takes away what it gave.
- **People keep their own roles**, and can be in several teams.
- **Only the owner** can make a team of managers.

### Open what a team made

A team has a kind, such as team or region. In a permission, choose **What people in a team made** under **Whose**.

- **Two teams of one kind** means either of them.
- **Two kinds**, such as a team and a region, means the maker is in both.
- **Their own items** need a permission of their own.

## Share one item

Under **Details**, pick people in **Shared with**. It lists those whose role opens what's shared with them, such as writers.

## New kinds of content

A new kind, such as books, starts closed for everyone but the owner and managers. When you add one, you choose whether visitors see what's published of it. **Staff → Roles** lists it under **Closed for now**. Choose **Choose who**, then **The same people as** posts, or go role by role.

## What's the same for everyone

**Staff → Roles** also lists what the site sets for everyone, which nobody can change, the owner included. Everyone can look after their own passkeys, for example, and adding or removing a passkey always asks for one. Below it are the site's own jobs, such as signing someone in, and the little each one is allowed to do.

## Check what someone can do

Open **Staff → Check access**, pick a person, Claude or a role, then an item. You get a yes or no for each action, with the reason. Checking changes nothing.

## Let another tool in

Make a key under **Staff → Outside tools**. It stays inside the roles you choose, and can never do more than you can. See [the web API](/docs/web-api) and [webhooks](/docs/webhooks).
