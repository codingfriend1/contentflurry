---
title: Insights
section: Ready-made plugins
order: 3
summary: Charts of what's read, how readers found you and what they searched for.
---
## See what's read

Insights adds a page of charts to the admin, made from your site's own count of readers. Turn that on under [**Settings → Readers**](/guides/readers) first. Then open **Insights** in the menu to see, for the last 7, 30 or 90 days or 12 months:

- How many views and reads there were, each day, and compared with the days before (not for 12 months, since the year before isn't kept)
- Which pages are read most, and how far down and for how long people read each
- How readers found you: search engines, social media, AI assistants, email, other websites, or another of your pages, and which websites and campaigns
- How far they got and how long they stayed, and whether on a phone, a tablet or a computer

Choose a page in the list to see it alone, with what people read just before it and next.

A view counts once someone has really been on a page for 30 seconds. It's a read when they got most of the way down, in a time that fits how long it is. Insights never knows who anyone is, because your site doesn't: there's no count of different or returning visitors.

Only the Owner and Managers see Insights, since only they see how often pages are read.

## Add Google search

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
