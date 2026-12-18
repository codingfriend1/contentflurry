---
title: Plugins
section: Use your site
order: 18
summary: Add a contact form, hearts or books, update them, and see what people sent.
---
A plugin adds something to your site, such as a form. It can only do what you allow, and it runs in a sandbox with no access to your files or passwords. It can only contact the outside services you approve.

## Add one

Open **Plugins**. Under **Add a plugin** are the ones that come with ContentFlurry:

| Plugin | What it does |
|---|---|
| Insights | A page of charts in the admin: what's read, where readers came from, how far they got and on what. See [below](#see-whats-read) |
| Related posts | Shows a few posts about the same things under each post. See [below](#show-related-posts) |
| Reactions | Visitors give a heart, a thumbs up or stars to what you write. See [below](#hearts-likes-and-stars) |
| Books | Books made of chapters, with a contents list and links from one chapter to the next. See [below](#write-a-book) |
| Contact form | Adds a form to your contact page. You get each message without showing your own address |
| Weekly summary | Emails you every Monday at 8:00: the posts that went live last week, and ones that turned a year old. It needs [email](/guides/email), and sends nothing in a week with nothing to say |
| Mailchimp | A signup form for your Mailchimp audience, and an email there for each new post. See [below](#keep-your-list-in-mailchimp) |
| Slack | Posts in a Slack channel when a post goes live. See [below](#announce-posts-in-slack) |

Choose **Add** to see what the plugin may do, then **Add and turn on**. ContentFlurry asks for your passkey first, unless you used it in the last five minutes.

The contact form shows on the page with the address `/contact` or `/contact-us`. If you don't have one, the Plugins page says so and links to a new page.

You choose where each plugin shows under [**Design → Plugin places**](/guides/design-and-menus#plugin-places). The built-in themes have four places. A theme made for your site needs its own: `<Slot name="footer" />` is where the two forms start, and `<Slot name="article.end" />` is where related posts starts. You can ask Claude to add them.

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

Some plugins work with another company's service, such as Slack or Mailchimp. Before you approve one, the Plugins page says:

- **Which address it contacts**, and why. It can't contact any other.
- **What it could send there.** That's everything the plugin can read. ContentFlurry can't tell what a plugin really sends, so approve it only if you'd trust that company with all of it.

If the service needs a key, choose **Add it** and paste the key. ContentFlurry stores it encrypted and adds it to each request itself. The plugin never gets it, and it's only sent to the address you added it for. Removing the plugin deletes the key.

Choose **Settings** to see its latest requests: when, to which address, and whether it worked. What was sent isn't kept, since it could be about someone. If it's about your visitors, mention the service in your privacy notice. **Privacy** lists these plugins for you.

## See what's read

Insights adds a page of charts to the admin, made from your site's own count of readers. Turn that on under [**Settings → Readers**](/guides/readers) first. Then open **Insights** in the menu to see, for the last 7, 30 or 90 days or 12 months:

- How many views and reads there were, each day, and compared with the days before (not for 12 months, since the year before isn't kept)
- Which pages are read most, and how far down and for how long people read each
- How readers found you: search engines, social media, AI assistants, email, other websites, or another of your pages, and which websites and campaigns
- How far they got and how long they stayed, and whether on a phone, a tablet or a computer

Choose a page in the list to see it alone, with what people read just before it and next.

A view counts once someone has really been on a page for 30 seconds. It's a read when they got most of the way down, in a time that fits how long it is. Insights never knows who anyone is, because your site doesn't: there's no count of different or returning visitors.

Only the Owner and Managers see Insights, since only they see how often pages are read.

### Add Google search

Insights can also show how often your pages came up in Google, how often people clicked, and what they searched for. Google Search Console knows this, and Insights copies it once an hour, so the page never waits for Google. It starts with the newest weeks, and reaches a year back in about a day. Google takes two or three days to count a day, so the newest days come in later. Google leaves out rare searches. Insights works without this, so skip it if you like.

Insights signs in to Google with a service account, a Google account for a program instead of a person. Your site keeps its key locked and only ever sends Google a short-lived pass made from it. The account can only read Search Console.

1. Your site has to be in [Search Console](https://search.google.com/search-console) already.
2. [Make a project](https://console.cloud.google.com/projectcreate) in Google Cloud, or pick one you have. It's free.
3. [Turn on the Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) for it.
4. [Make a service account](https://console.cloud.google.com/iam-admin/serviceaccounts/create). Any name will do, and it needs no roles. Copy its email, which ends in `.iam.gserviceaccount.com`. It's also `client_email` in the key file you download next.
5. Open it in [Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), choose **Keys**, then **Add key**, **Create new key** and **JSON**. A file downloads.
6. In Search Console, open [Users and permissions](https://search.google.com/search-console/users), choose **Add user**, paste the account's email and give it **Restricted** access. Since April 2026, Search Console sometimes says it can't find the email of a new service account. That's a problem on Google's side: go on with the next step, and try adding it again in a few hours. Some have waited a day or two.
7. In your admin, open **Plugins**, then Insights' **Settings**. Paste the whole file into **Service account key**, and delete the file from your computer. If your property is a domain property, type `sc-domain:` and the domain under **Search Console property**.

If Google says creating keys isn't allowed, your project is in an organization that blocks it, which is how organizations made since 2024 start. Someone who manages it can turn off `iam.disableServiceAccountKeyCreation` and `iam.managed.disableServiceAccountKeyCreation` for this project in [Organization policies](https://console.cloud.google.com/iam-admin/orgpolicies), as [Google explains](https://docs.cloud.google.com/organization-policy/manage-baseline-constraints). Or make the project with a personal Google account instead.

## Show related posts

The Related posts plugin picks posts that share a tag or category with the one someone is reading. Sharing a rare tag counts for more than one that most posts have, and between equals the newest wins. It looks at your 200 newest posts.

Nothing in common means nothing to show, so give your posts tags or categories. In the Editorial theme, which already lists more from the same category, that list comes back when the plugin finds nothing.

Under **Settings** you can change the heading, how many posts show, and whether they have pictures and summaries. A page only members can open is never listed.

## Hearts, likes and stars

Add the **Reactions** plugin, and visitors can give a heart to each post. It shows at the end of the article. Put it at the start under [**Design → Plugin places**](/guides/design-and-menus#plugin-places), or anywhere in the text with **+ Block**.

Under **Settings** you choose:

- **What visitors give:** a heart, a thumbs up, or one to five stars. If you change it later, what they gave before is kept and comes back when you switch back.
- **What they can give it to:** only posts, your own content types too, or pages as well.
- **Only members can**, if your site has [members](/guides/members).
- **Show visitors how many there are.**
- **The words** beside the heart or thumbs up, and after the number, such as “12 people found this useful”.

The same page lists what people like most. To show that list on your site, open a page, press **+ Block** and choose the list under Reactions.

Pressing again takes it back. Each browser counts once, so someone with a phone and a computer can give two. Nobody has to say who they are, and your site can't tell either: it keeps the page, the answer and a scrambled number, with no name, address or time. The number comes from a cookie that's set when someone presses, and your pages never get it.

## Write a book

Add the **Books** plugin, and **Books** and **Book chapters** appear under **Content**. You write them in the same editor as posts, with drafts, previews, versions and scheduling.

1. Under **Content → Books**, write the book: its title, who wrote it, a summary, a cover and an introduction. Publish it.
2. Under **Content → Book chapters**, write each chapter. Choose its book, and give it a number for its place. To put one between 2 and 3, use 2.5.
3. To show all your books on one page, open that page, press **+ Block** and choose **Book**.

The book's page lists its chapters. Each chapter says which book it's in and links to the one before and after. Only published chapters are listed and counted, so you can put a book out one chapter at a time.

Books live at `/books/…` and chapters at `/chapters/…`. Change that under **Settings → Addresses**. Old links keep working.

Only you and managers can work on your books at first. To let others, or Claude, join in, go to **People → Roles** and choose **Choose who** next to Books, and again next to Book chapters.

If you remove the plugin, your books and chapters stay, with their pages. Only the contents list and the links between chapters go, and come back with the plugin.


## Announce posts in Slack

1. Open [Create an app in Slack](https://api.slack.com/apps?new_app=1), choose to make it yourself instead of from a manifest, give it a name such as your site's, and pick your workspace.
2. In the app, open **OAuth & Permissions**. Under **Bot Token Scopes**, add `chat:write`.
3. At the top of the same page, choose **Install to Workspace** and allow it. Copy the bot token it shows, which starts with `xoxb-`.
4. In Slack, open the channel and type `/invite @` and the app's name.
5. On your site, open **Plugins** and add **Slack**. Choose **Add it**, paste the token and save.
6. Under **Settings**, fill in the channel's ID. In Slack, choose the channel's name at the top: the ID is at the bottom of the window.

From then on, each post that goes live is announced with its title, summary and link. Changes to a post that's already live aren't. If Slack refuses a message, Home tells you why.

The link needs your site's address. If it's missing, [set it](/guides/publish-and-host).

## Keep your list in Mailchimp

ContentFlurry can [email new posts to subscribers](/guides/subscribers) by itself. Use this plugin instead if you want your list and emails to stay in [Mailchimp](https://mailchimp.com), a service that sends newsletters. With both on, your pages have two forms, and someone on both lists gets two emails.

1. In Mailchimp, open [API keys](https://admin.mailchimp.com/account/api/), choose **Create A Key**, give it a name such as your site's, and copy it. Mailchimp shows it once.
2. On your site, open **Plugins** and add **Mailchimp**. Choose **Add it**, paste the key and save.
3. In Mailchimp, open **Audience**, then **More options → Audience settings**, and copy the **Audience ID**.
4. Back on your site, under **Settings** for the plugin, paste it and choose what happens when a post goes live:
   - **Make a draft in Mailchimp**, for you to check and send. This is how it starts out.
   - **Send an email right away.** There's no time to take it back.
   - **Do nothing**, for only the form.

The form shows at the bottom of your pages, and you can [move it](/guides/design-and-menus#plugin-places). Mailchimp asks each new person to confirm. Your site doesn't keep their addresses, and the plugin can't see the subscribers your site has itself.

- Each post has one email, with its title, summary and a link, sent from the name and address in your audience's settings. Change how a draft looks in Mailchimp before you send it.
- Posts for members only, and posts dated more than a day ago, have none.
- Someone who unsubscribed can't come back through this form. They can through Mailchimp's own.
- Mailchimp sets how many people you can have and how many emails you can send on your [plan](https://mailchimp.com/pricing/marketing/).
- If Mailchimp refuses something, Home tells you why.

## See what people sent

Messages and subscribers are listed under **Plugins** in the menu, newest first. Choose an address to write back, or **Download CSV** to take the list to another service. Only people who manage the site can see them. Claude can't, unless you allow it by name.

To hear about each one by email, [set up email](/guides/email).

## Update one

New versions of the built-in plugins come with new versions of ContentFlurry. For one from npm, choose **Check for a new version**. If **Check for new versions** is on under **Site health → Updates**, your site also looks once a day. Nothing changes by itself: Home and the Plugins page tell you when one is ready. **See the update** shows what's new and anything more it asks to do, and you decide.

If something looks wrong afterwards, choose **Go back** on the Plugins page.

If Claude changed the plugin for you, those changes come along when they're in different places from what's new. When they aren't, you can ask Claude to combine them, with words to copy on the page, or update without Claude's changes. The version you had is kept.

## Turn off or remove one

**Turn off** stops a plugin and keeps it on the page. **Remove** takes it off your site. Either way, what it collected is kept. To delete that too, select the entries in its list and move them to the trash, where they're deleted for good after 30 days.

## Something else

Ask Claude to write a plugin for you. It waits on the Plugins page until you approve it. Or [build one yourself](/guides/build-a-plugin).
