---
title: Export to WordPress
section: Getting started
order: 6
summary: Take your posts, pages and images to a WordPress site.
---
Go to **Settings → Export to WordPress**. Nothing changes on your ContentFlurry site.

## Make the file

1. Check **Address of this site**. It has to be the one visitors use.
2. Choose **Prepare my file**, then **Download the file**.
3. Do you have [content types of your own](/guides/content-types), such as books? Choose **Download the plugin** too.

You need to be the owner, or have a role that manages settings.

## Bring it into WordPress

1. Got the plugin? Open **Plugins → Add Plugin → Upload Plugin**, install it and activate it. Keep it on.
2. Open **Tools → Import**. Under **WordPress**, choose **Install Now**, then **Run Importer** ([WordPress's steps](https://wordpress.org/documentation/article/importing-content/)).
3. Choose the `.xml` file, and say who wrote what.
4. Tick **Download and import file attachments**.
5. Copy the settings that the export page lists, such as **Permalinks**. They keep your addresses the same.

> **Keep your ContentFlurry site online until your images are there.** WordPress fetches them from it.

If WordPress says the file is too big, ask your host to raise the upload limit.

> **The file has email addresses in it**, of people who commented. Delete your copy when you're done.

## Bring your subscribers

WordPress sends no newsletters by itself, so your list goes into an email plugin there.

1. Under **Settings → Export to WordPress**, choose **Download subscribers**.
2. Import that file in your plugin:

| Plugin | Where |
|---|---|
| [MailPoet](https://kb.mailpoet.com/article/126-importing-subscribers-with-csv-files) | **MailPoet → Subscribers → Import**. Choose a list, and the status **Subscribed** |
| [FluentCRM](https://docs.fluentcrm.com/import-contacts-into-fluentcrm) | **All Contacts → Import → CSV file**. Set **New Contact Status** to subscribed |
| [Newsletter](https://www.thenewsletterplugin.com/documentation/addons/extended-features/advanced-import/) | Add its free **Import/Export addon**, and match **Email** |

3. Turn off subscribers here, so nobody gets two emails.

Everyone in the file agreed to your emails, so they don't have to confirm again. To keep a record of when each one joined, choose **Download the list** under **Audience → Subscribers** as well.

## What goes along

| Here | In WordPress |
|---|---|
| Posts and pages | The same, as blocks you can edit. A page under another one stands on its own, so its address stays |
| Drafts and scheduled posts | Drafts and scheduled posts |
| Pages for members or your team | Private |
| Categories, tags and menus | The same. Choose each menu's place in your theme |
| Images on live pages | In the Media Library, with their descriptions |
| Comments and answers | The same, with email addresses |
| Titles and descriptions for search | In the Yoast SEO plugin's fields |
| Your own fields | Custom fields |
| Who wrote it | The name visitors see |

If a live post has changes you haven't published, the file has what visitors read now.

## What stays behind

- **Member accounts**
- **Your theme.** Choose one in WordPress
- **What plugins show or keep**, such as hearts and contact messages
- **Sensitive fields**, images that aren't on a live page, visitor numbers, old versions and redirects

The export page lists the images, messages and fields it left out.

## Do you want plain files instead?

[`contentflurry export`](/docs/commands) makes your site as HTML pages, which any host can show.
