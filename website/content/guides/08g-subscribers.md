---
title: Subscribers
section: Manage your site
order: 5
summary: Let people get your new posts by email, sent from your own mail account, with no newsletter service.
---
People can leave their email address, and your site writes to them when you publish something new. They need no account, so they aren't [members](/guides/members). Your own mail account sends the emails, and no other company gets the list.

Subscribers are off until you turn them on.

## Turn them on

1. Set up [email](/guides/email).
2. Open **Audience → Subscribers**. Choose what they hear about. Posts are ticked to start with.
3. Choose where the form shows, such as the bottom of every page. It also has a page of its own at `/subscribe`, for a menu or a button. If you have a page of your own at that address, yours is the one that shows.
4. Set the most emails your site may send in 24 hours. [More about that below](#how-many-you-can-send).
5. Choose [when the emails go out](#what-goes-out-and-when).
6. Press **Turn on subscribers**, and choose [how the emails look](#how-the-emails-look).

Try it with your own address first.

## How someone gets on the list

They type their address, and your site emails them a button to press. They're on the list once they press it. So nobody can sign up someone else, and you don't write to addresses that don't exist. If they never press it, their address is deleted after 3 days.

## Bring over a list you have

Choose **Bring over a list** under **Audience → Subscribers**, and give it a CSV file from the service you used.

- **MailPoet:** in WordPress, open **MailPoet → Subscribers → Export**. Choose the list and keep the email and status fields. Choose **CSV**, not Excel.
- **Mailchimp:** open **Audience → Export audience** and choose **Export CSV**. Mailchimp emails you when it's ready. Use the file of subscribed contacts.
- **Anything else:** any CSV file with a column of email addresses.

You see how many people would be added before anything happens. If the file says who unsubscribed, bounced or never confirmed, they're left out. Someone who stopped on one of your lists there is left out too. MailPoet calls people “inactive” when it hasn't seen them open an email for a long time, and they're left out as well.

Those who are added don't have to confirm again, so bring over only people who asked for these emails. They hear nothing until you publish the next new thing. Turn off the emails of the old service first, so nobody gets two.

**You can do it again.** While your old site still runs, export the list again later and bring it over. New people are added, and nobody is there twice. If someone on your list here has stopped in the new file, you can take them off in the same step.

Always use a file you just exported. Someone who stops here is deleted, so your site can't recognize them in an old file.

## What goes out, and when

When something goes live for the first time, everyone on the list gets one email with its title, its summary and a link. If it has no summary, it's the start of the text.

Under **Audience → Subscribers → Settings**, you choose when:

- **10 minutes after each one.** This is how it starts out.
- **Once a day**, at a time you choose. Everything new since the last time goes out in one email, and a day with nothing new has no email. The time goes by your site's time zone. What you publish in the last 10 minutes before it waits for the next day.

An email can't be taken back, so there are always 10 minutes to notice a mistake. Until it goes out, **Audience → Subscribers** has **Don't send it**. Taking the page down stops it too. The email says what the page says when it's sent, so a typo you fix before then is fixed there as well.

Nothing goes out for:

- changes to something that's already live, or publishing it again
- what isn't open to everyone
- what you import from another site
- anything with a date more than a day ago

In the editor, the **Status** tab says what will happen to this one. You can leave it out before you publish, or send it later if it never went out. A page is never sent twice.

## How the emails look

**Audience → Subscribers → Look** shows an email with your newest posts, and what you can change about it:

- your logo at the top, from your site's settings, or your site's name
- the cover picture of each post
- the color of the button, which starts as your theme's main color
- words at the start and at the end, such as your postal address

**Send me this one** sends it to your own address, which is the best way to see it in a real mail app. Some, like Gmail, don't show a logo in the SVG format, and show your site's name instead. Use a PNG if you can. Outlook's older Windows app doesn't show WebP pictures.

For a design of your own, your theme can [draw the whole email](/docs/comments-search-email#the-email-to-subscribers). Claude can write that for you.

## How many you can send

Mail providers stop an account that sends too many. Your site stays under the number you choose and sends the rest the next day, so a long list takes longer and nobody is missed. Sign-in codes and invites use the same account, so leave some room for them.

| Provider | Emails a day |
|---|---|
| Hostinger Email, Business Starter | [1,000](https://www.hostinger.com/support/4625828-parameters-and-limits-of-hostinger-email) |
| Hostinger Email, Business Standard and Premium | 3,000 |
| Hostinger Email, free or on trial | 100 |
| Another provider | Look for “sending limit” in its help |

If your domain is less than a month old, Hostinger has [a lower limit](https://www.hostinger.com/support/hostinger-mail-sending-limit-for-newly-registered-domains/) at first. Hostinger [allows newsletters](https://www.hostinger.com/support/1583510-is-mass-mailing-supported-at-hostinger/) to people who asked for them, which everyone on this list did.

Your site sends about 60 a minute at most. An address that doesn't work is tried a few times over about a day and a half. If several fail one after the other, it waits ten minutes and tells you on Home.

To stay out of spam folders, set up [SPF and DKIM](/guides/email#keeping-messages-out-of-spam) for your domain.

## Stopping

Every email has a link that stops them. It opens a page with one button, and pressing it deletes the address. Mail apps such as Gmail also show an unsubscribe button of their own, if your site has an `https` address. The links keep working after you turn subscribers off.

If someone writes to you instead, find their address under **Audience → Subscribers** and press **Remove**.

If an address stops existing, your mail provider sends a message about it to the mailbox you send from. Remove those by hand.

## What's kept

- The address, when they signed up, and which emails are on their way. Nothing else.
- Emails have no tracking. Their pictures have the same address for everyone, so your site can't tell who opened one. If you [count readers](/guides/readers), visits from these emails are counted as coming from email, without saying who.
- Only the owner and managers can see the list. Claude, other tools and plugins can't.
- **Download the list** gives you a file you can open in a spreadsheet, so you can always take it with you.
- Restoring a backup leaves the list as it is now, so nobody who stopped comes back.

The draft of a privacy notice under **Site health → Privacy** has a part about this once it's on.

Some countries, like the United States, ask for a postal address in emails that sell something. **Look** has a box for words at the end of every email.
