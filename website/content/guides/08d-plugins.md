---
title: Plugins
section: Ready-made plugins
order: 1
summary: Add something new to your site, such as a contact form or hearts, and choose what it may do.
---
A plugin adds something to your site. It can only do what you allow, it can't reach your files or passwords, and it only contacts the outside services you approve.

## Add one

1. Open **Plugins**. The ones that come with ContentFlurry are under **Add a plugin**.
2. Choose **Add** to see what it may do.
3. Choose **Add and turn on**. ContentFlurry asks for your passkey first, unless you used it in the last five minutes.

![Adding a plugin: a list of what it may do, each with how risky that is, and the Add and turn on button.](../images/add-a-plugin.png)

| Plugin | What it does |
|---|---|
| Contact form | Adds a form to your contact page. You get each message without showing your own address |
| [Reactions](/guides/hearts-and-related-posts#hearts-likes-and-stars) | Visitors give a heart, a thumbs up or stars to what you write |
| [Related posts](/guides/hearts-and-related-posts#show-related-posts) | Shows a few posts about the same things under each post |
| [Insights](/guides/insights) | Charts of what's read, where readers came from and how far they got |
| [Mailchimp](/guides/mailchimp) | A signup form for your Mailchimp list, and an email there for each new post |

The contact form shows on the page with the address `/contact` or `/contact-us`. If you don't have one, the Plugins page says so and links to a new page.

**Want something else?** Ask Claude to write a plugin for you, or [build one yourself](/docs/first-plugin). You can also [add one from npm](/guides/plugin-safety#add-one-from-npm).

## Approve one that Claude made

It's on the Plugins page and does nothing yet. Read what it may do, then choose **Approve and turn on**.

![A plugin that waits for approval. It says that it does nothing until you approve it, and that its risk is low.](../images/approve-a-plugin.png)

## How risky a plugin is

Beside each thing a plugin asks for is a level, with the riskiest first. Press **Why** to read what could go wrong.

| Level | What it means | Such as |
|---|---|---|
| Low risk | It only works with what's public, or its own data | Reading live posts, counting hearts |
| Medium risk | The harm is limited, or can be undone | Writing drafts, sending what's typed in its form to another company |
| High risk | It can't be undone, is about private things, or changes your live site without asking you | Reading every member's address, publishing, deleting |

The plugin as a whole gets the level of the riskiest thing it asks for. Before you turn on one with a high risk, ContentFlurry asks whether you trust who made it.

The level says what a plugin *could* do if its code were bad. It doesn't say that the code is bad, and a low level is no promise that a plugin is good.

## Choose where it shows

Open [**Design → Plugin places**](/guides/design-and-menus#plugin-places). The built-in themes have four places. In a theme made for your site, ask Claude to add them. (For developers: `<Slot name="footer" />` is where the two forms start, and `<Slot name="article.end" />` is where related posts starts.)

## Change its words

Choose **Settings** on a plugin to change things like its heading, the text on its button and the message people see afterwards. For the contact form, you can also stop asking for a name. Changes show on your site as soon as you save.

**Use the original settings** puts everything back. If you remove a plugin and add it again later, your settings are still there.

## See what people sent

Messages and subscribers are listed under **Plugins** in the menu, newest first. Choose an address to write back, or **Download CSV** to take the list to another service. Only people who manage the site can see them. Claude can't, unless you allow it by name.

To hear about each one by email, [set up email](/guides/email).

## Update one

New versions of the built-in plugins come with new versions of ContentFlurry. For one from npm, choose **Check for a new version**. If **Check for new versions** is on under **Site health → Updates**, your site also looks once a day. Nothing changes by itself: Home and the Plugins page tell you when one is ready. **See the update** shows what's new and anything more it asks to do, and you decide.

If something looks wrong afterwards, choose **Go back** on the Plugins page.

If Claude changed the plugin for you, those changes come along when they're in different places from what's new. When they aren't, you can ask Claude to combine them, with words to copy on the page, or update without Claude's changes. The version you had is kept.

## Turn off or remove one

**Turn off** stops a plugin and keeps it on the page. **Remove** takes it off your site. Either way, what it collected is kept. To delete that too, select the entries in its list and move them to the trash, where they're deleted for good after 30 days.

## Add Google search

The Insights plugin can show what people searched for in Google before they came to you. [How to set it up](/guides/insights#add-google-search).
