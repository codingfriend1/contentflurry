---
title: Insights
section: Ready-made plugins
order: 3
summary: Charts of what's read, how readers found you and what they searched for.
---
## See what's read

1. Turn on counting under [**Settings → Readers**](/guides/readers).
2. Add **Insights** under **Plugins**.
3. Open **Insights** in the menu.

You see, for 7, 30 or 90 days or a year:

- views and reads, each day
- which pages are read most, how far and for how long
- how readers found you: search, social media, AI assistants, email or other sites
- whether they used a phone, a tablet or a computer

Choose a page to see it alone, with what people read before and after it.

It never knows who anyone is, so there's no count of different visitors. Only the owner and managers see it.

## Add Google search

This is optional. It shows how often your pages came up in Google, how often people clicked, and what they searched for. Google takes two or three days to count a day, and leaves out rare searches.

Insights signs in with a **service account**, a Google account for a program. It can only read Search Console.

1. Your site has to be in [Search Console](https://search.google.com/search-console) already.
2. [Make a project](https://console.cloud.google.com/projectcreate) in Google Cloud, or pick one you have. It's free.
3. [Turn on the Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) for it.
4. [Make a service account](https://console.cloud.google.com/iam-admin/serviceaccounts/create). Any name will do, and it needs no roles. Copy its email, which ends in `.iam.gserviceaccount.com`.
5. Open it in [Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), choose **Keys**, then **Add key**, **Create new key** and **JSON**. A file downloads.
6. In Search Console, open [Users and permissions](https://search.google.com/search-console/users), choose **Add user**, paste the account's email and give it **Restricted** access.
7. In your admin, open **Plugins**, then Insights' **Settings**. Paste the whole file into **Service account key**, and delete the file from your computer. For a domain property, type `sc-domain:` and the domain under **Search Console property**.

Insights then copies your numbers once an hour. The newest weeks come first, and a year is there in about a day.

### If something doesn't work

- **Search Console can't find the account's email.** This happens with new accounts. Do the last step, and try adding it again in a few hours, or a day or two later.
- **Google says creating keys isn't allowed.** Your project is in an organization that blocks it. Whoever manages it can turn off `iam.disableServiceAccountKeyCreation` and `iam.managed.disableServiceAccountKeyCreation` for this project in [Organization policies](https://console.cloud.google.com/iam-admin/orgpolicies) ([Google explains](https://docs.cloud.google.com/organization-policy/manage-baseline-constraints)). Or make the project with a personal Google account.
