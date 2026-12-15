---
title: Plugins
section: Use your site
order: 15
summary: Add a contact form or newsletter signup, update them, and see what people sent.
---
A plugin adds something to your site, such as a form. It can only do what you allow, and it runs in a sandbox with no access to your files or passwords. It can only contact the outside services you approve.

## Add one

Open **Plugins**. Under **Add a plugin** are the ones that come with ContentFlurry:

| Plugin | What it does |
|---|---|
| Contact form | Adds a form to your contact page. You get each message without showing your own address |
| Newsletter signup | Adds a form at the bottom of every page and keeps the list of addresses. You send the newsletter yourself, with the email service you like |

Choose **Add** to see what the plugin may do, then **Add and turn on**. ContentFlurry asks for your passkey first, unless you used it in the last five minutes.

The contact form shows on the page with the address `/contact` or `/contact-us`. If you don't have one, the Plugins page says so and links to a new page.

Both forms show where your theme has a place for them. The built-in themes do. A theme made for your site needs `<Slot name="footer" />`; you can ask Claude to add it.

## Add one from npm

npm is a public library of code where anyone can publish a plugin.

1. Open the [ContentFlurry plugins on npm](https://www.npmjs.com/search?q=keywords:contentflurry-plugin) and copy the name of the one you want.
2. Open **Plugins**, paste it under **Add a plugin from npm** and choose **Look it up**. Nothing is added yet.
3. Read who made it and what it may do. If you trust them, choose **Add and turn on**.

ContentFlurry doesn't check these plugins. They run in the same sandbox as every other plugin and can only do what you allow. But a plugin can show anything on your pages and receives what visitors type in its forms, so add only ones from people you trust.

When you look one up, npm sees your server's address, and nothing about you or your visitors.

## Change its words

Choose **Settings** on a plugin to change things like its heading, the text on its button and the message people see afterwards. For the contact form, you can also stop asking for a name. Changes show on your site as soon as you save.

**Use the original settings** puts everything back. If you remove a plugin and add it again later, your settings are still there.

## Plugins that contact other services

Some plugins work with another company's service, such as one that sends newsletters. Before you approve one, the Plugins page says:

- **Which address it contacts**, and why. It can't contact any other.
- **What it could send there.** That's everything the plugin can read. ContentFlurry can't tell what a plugin really sends, so approve it only if you'd trust that company with all of it.

If the service needs a key, choose **Add it** and paste the key. ContentFlurry stores it encrypted and adds it to each request itself. The plugin never gets it, and it's only sent to the address you added it for. Removing the plugin deletes the key.

Choose **Settings** to see its latest requests: when, to which address, and whether it worked. What was sent isn't kept, since it could be about someone. If it's about your visitors, mention the service in your privacy notice. **Privacy** lists these plugins for you.

## See what people sent

Messages and subscribers are listed under **Plugins** in the menu, newest first. Choose an address to write back, or **Download CSV** to take the list to another service. Only people who manage the site can see them. Claude can't, unless you allow it by name.

To hear about each one by email, [set up email](/guides/email).

## Update one

New versions of the built-in plugins come with new versions of ContentFlurry. For one from npm, choose **Check for a new version**. If **Check for new versions** is on under **Site health → Updates**, your site also looks once a day. Nothing changes by itself: Home and the Plugins page tell you when one is ready. **See the update** shows what's new and anything more it asks to do, and you decide.

If something looks wrong afterwards, choose **Go back** on the Plugins page.

If Claude changed the plugin for you, those changes come along when they're in different places from what's new. When they aren't, you can update without them and ask Claude to make them again. The version you had is kept.

## Turn off or remove one

**Turn off** stops a plugin and keeps it on the page. **Remove** takes it off your site. Either way, what it collected is kept. To delete that too, select the entries in its list and move them to the trash, where they're deleted for good after 30 days.

## Something else

Ask Claude to write a plugin for you. It waits on the Plugins page until you approve it. Or [build one yourself](/guides/build-a-plugin).
