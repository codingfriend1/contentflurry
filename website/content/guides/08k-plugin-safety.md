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

ContentFlurry doesn't check these plugins. They run in the same sandbox as every other plugin and can only do what you allow. But a plugin can show anything on your pages and receives what visitors type in its forms, so add only ones from people you trust.

When you look one up, npm sees your server's address, and nothing about you or your visitors.

## Let a plugin do less

The Plugins page lists what each plugin reads and changes, down to the fields. You can allow less:

1. Under **Staff → Roles**, [make a role](/guides/people-and-sign-in#your-own-roles) that opens only what the plugin should get, such as posts in one category without their text.
2. On the plugin, open **Let it do less**, choose the role and save.

The plugin then does only what both its own list and the role allow. What it collected itself stays open to it. If it stops working, it needs something you left out: choose **No limit** or add that to the role.

## Plugins that contact other services

Some plugins work with another company's service, such as Mailchimp. Before you approve one, the Plugins page says:

- **Which address it contacts**, and why. It can't contact any other.
- **What it could send there.** That's everything the plugin can read. ContentFlurry can't tell what a plugin really sends, so approve it only if you'd trust that company with all of it.

If the service needs a key, choose **Add it** and paste the key. ContentFlurry stores it encrypted and adds it to each request itself. The plugin never gets it, and it's only sent to the address you added it for. Removing the plugin deletes the key.

Choose **Settings** to see its latest requests: when, to which address, and whether it worked. What was sent isn't kept, since it could be about someone. If it's about your visitors, mention the service in your privacy notice. **Site health → Privacy** lists these plugins for you.
