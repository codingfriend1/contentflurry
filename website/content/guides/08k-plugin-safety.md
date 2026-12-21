---
title: Plugins from other people
section: Ready-made plugins
order: 5
summary: Add a plugin from npm, let one do less, and see what it sends to other companies.
---
## Add one from npm

npm is a public library of code where anyone can publish a plugin.

1. Open the [ContentFlurry plugins on npm](https://www.npmjs.com/search?q=keywords:contentflurry-plugin) and copy the name of the one you want.
2. Open **Plugins**, paste it under **Add a plugin from npm** and choose **Look it up**. Nothing is added yet.
3. Read who made it and what it may do. If you trust them, choose **Add and turn on**.

> **Add only plugins from people you trust.** ContentFlurry doesn't check them. They can only do what you allow, but they can show anything on your pages, and they receive what visitors type in their forms.

## Let a plugin do less

The Plugins page lists what each plugin reads and changes, down to the fields. You can allow less:

1. Under **Staff → Roles**, [make a role](/guides/roles-and-teams#make-a-role) that opens only what the plugin should get, such as posts in one category without their text.
2. On the plugin, open **Let it do less**, choose the role and save.

It then does only what both its own list and the role allow. If it stops working, choose **No limit**, or add what it needs to the role.

## Plugins that contact other services

Some plugins work with another company's service, such as Mailchimp. Before you approve one, the Plugins page says:

- **Which address it contacts**, and why. It can't contact any other.
- **What it could send there.** That's everything the plugin can read. ContentFlurry can't tell what a plugin really sends, so approve it only if you'd trust that company with all of it.

**Does the service need a key?** Choose **Add it** and paste it. ContentFlurry stores it encrypted and adds it to each request, so the plugin never gets it. Removing the plugin deletes it.

**Settings** shows its latest requests: when, where to, and whether they worked.

If it's about your visitors, mention the service in your privacy notice. **Site health → Privacy** lists these plugins for you.
