---
title: Plugins
section: Use your site
order: 15
summary: Add a contact form or newsletter signup, update them, and see what people sent.
---
A plugin adds something to your site, such as a form. It can only do what you allow, and it runs in a sandbox with no access to your files, passwords or other sites.

## Add one

Open **Plugins**. Under **Add a plugin** are the ones that come with ContentFlurry:

| Plugin | What it does |
|---|---|
| Contact form | Adds a form to your contact page. You get each message without showing your own address |
| Newsletter signup | Adds a form at the bottom of every page and keeps the list of addresses. You send the newsletter yourself, with the email service you like |

Choose **Add** to see what the plugin may do, then **Add and turn on**. ContentFlurry asks for your passkey first, unless you used it in the last five minutes.

The contact form shows on the page with the address `/contact` or `/contact-us`. If you don't have one, the Plugins page says so and links to a new page.

Both forms show where your theme has a place for them. The built-in themes do. A theme made for your site needs `<Slot name="footer" />`; you can ask Claude to add it.

## Change its words

Choose **Settings** on a plugin to change things like its heading, the text on its button and the message people see afterwards. For the contact form, you can also stop asking for a name. Changes show on your site as soon as you save.

**Use the original settings** puts everything back. If you remove a plugin and add it again later, your settings are still there.

## See what people sent

Messages and subscribers are listed under **Plugins** in the menu, newest first. Choose an address to write back, or **Download CSV** to take the list to another service. Only people who manage the site can see them. Claude can't, unless you allow it by name.

To hear about each one by email, [set up email](/guides/email).

## Update one

New versions come with new versions of ContentFlurry. Nothing changes by itself: Home and the Plugins page tell you when one is ready. **See the update** shows what's new and anything more it asks to do, and you decide.

If something looks wrong afterwards, choose **Go back** on the Plugins page.

If Claude changed the plugin for you, those changes come along when they're in different places from what's new. When they aren't, you can update without them and ask Claude to make them again. The version you had is kept.

## Turn off or remove one

**Turn off** stops a plugin and keeps it on the page. **Remove** takes it off your site. Either way, what it collected is kept. To delete that too, select the entries in its list and move them to the trash, where they're deleted for good after 30 days.

## Something else

Ask Claude to write a plugin for you. It waits on the Plugins page until you approve it. Or [build one yourself](/guides/build-a-plugin).
