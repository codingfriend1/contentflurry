---
title: Subscribers
section: Manage your site
order: 6
summary: Email people your new posts, from your own mail account.
---
People leave their email address, and your site writes to them when you publish. They need no account, and no newsletter company gets your list.

## Turn them on

1. [Set up email](/guides/email).
2. Open **Audience → Subscribers** and choose what people hear about. Posts are ticked to start with.
3. Choose where the form shows. It also has its own page at `/subscribe`.
4. Set the [most emails a day](#how-many-you-can-send).
5. Choose [when they go out](#what-goes-out-and-when).
6. Press **Turn on subscribers**, and choose [how the emails look](#how-the-emails-look).

Try it with your own address first.

**Nobody can sign up someone else.** People are on the list once they press a button in an email. If they don't, their address is deleted after 3 days.

## Bring over a list you have

Under **Audience → Subscribers**, choose **Bring over a list** and give it a CSV file:

| From | How to get the file |
|---|---|
| MailPoet | In WordPress, **MailPoet → Subscribers → Export**. Keep the email and status fields, and choose **CSV** |
| Mailchimp | **Audience → Export audience → Export CSV**. Use the file of subscribed contacts |
| Anything else | Any CSV file with a column of email addresses |

You see how many people would be added first. Those who unsubscribed, bounced or never confirmed are left out.

- **Bring over only people who asked for these emails.** They don't have to confirm again.
- **Turn off the old service's emails first**, so nobody gets two.
- **Do it again any time** with a file you just exported. Nobody is added twice.

> Don't use an old file. Someone who stopped here is deleted, so your site can't recognize them in it.

## What goes out, and when

When something goes live for the first time, everyone gets an email with its title, summary and a link.

Under **Audience → Subscribers → Settings**, choose:

- **10 minutes after each one**, which is how it starts.
- **Once a day**, at a time you pick. Everything new goes in one email.

**Made a mistake?** Until it goes out, choose **Don't send it** under **Audience → Subscribers**, or take the page down. An email can't be taken back.

Nothing goes out for changes to a live page, imported posts, pages that aren't open to everyone, or anything dated more than a day ago.

To leave one post out, open its **Status** tab before you publish.

## How the emails look

Under **Audience → Subscribers → Look**, choose the logo, pictures, button color, and words at the start and end. **Send me this one** shows you the real thing in your own mail app.

Use a PNG logo if you can, since some mail apps don't show SVG.

For your own design, your theme can [draw the whole email](/docs/comments-search-email#the-email-to-subscribers). Claude can write that for you.

## How many you can send

Mail providers stop an account that sends too many. Your site stays under your number and sends the rest the next day. Leave some room for sign-in codes, which use the same account.

| Provider | Emails a day |
|---|---|
| Hostinger Email, Business Starter | [1,000](https://www.hostinger.com/support/4625828-parameters-and-limits-of-hostinger-email) |
| Hostinger Email, Business Standard and Premium | 3,000 |
| Hostinger Email, free or on trial | 100 |
| Another provider | Look for "sending limit" in its help |

With Hostinger, a domain less than a month old has [a lower limit](https://www.hostinger.com/support/hostinger-mail-sending-limit-for-newly-registered-domains/).

To stay out of spam folders, [set up SPF and DKIM](/guides/email#keeping-messages-out-of-spam).

## Stopping

Every email has a link that stops them, and it keeps working after you turn subscribers off. Pressing it deletes the address.

- **Someone writes to you instead?** Find their address and press **Remove**.
- **An address stopped existing?** Your mail provider tells you in the mailbox you send from. Remove it by hand.

> Some countries, like the United States, ask for a postal address in emails that sell something. Put yours in the words at the end.

## What's kept

- **Only** the address, when they signed up, and which emails are on their way.
- **No tracking.** Your site can't tell who opened an email.
- **Only the owner and managers** see the list. Claude, tools and plugins can't.
- **Download the list** any time, or [move it to a WordPress email plugin](/guides/export-to-wordpress#bring-your-subscribers).
- **Restoring a backup** leaves the list as it is now, so nobody who stopped comes back.
