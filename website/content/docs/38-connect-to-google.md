---
title: Connect to Google
section: More for plugins
order: 38
summary: Google's APIs want a sign-in, not a key. The site does it for you with a service account.
---
Set `account` with the access you need. The owner pastes a service account's key file instead of a key:

```ts
services: {
  google: {
    host: "searchconsole.googleapis.com",
    why: "show how people find the site in Google",
    key: {
      label: "Service account key (JSON)",
      url: "https://console.cloud.google.com/iam-admin/serviceaccounts",
      account: { scopes: ["https://www.googleapis.com/auth/webmasters.readonly"] },
    },
  },
},
```

Then use `services.google.get(…)` as with [any service](/docs/services).

- **Your plugin never sees** the file, the private key or the token.
- **`host` has to end in `.googleapis.com`**, so a token never goes to anyone else.
- **The owner approves the scopes** along with the address. Changing them asks again.

## What the owner does

1. [Make a project](https://console.cloud.google.com/projectcreate) in Google Cloud, or pick one you have.
2. Turn on the API for it, such as [the Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com).
3. [Make a service account](https://console.cloud.google.com/iam-admin/serviceaccounts/create). It needs no roles.
4. Open it in [Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), choose **Keys**, then **Add key**, **Create new key** and **JSON**. Paste the whole file into the plugin's **Settings**.
5. Let the account in where the data is. For Search Console, open [Users and permissions](https://search.google.com/search-console/users), choose **Add user**, and give the account's email **Restricted** access.

## If Google says creating keys isn't allowed

Your project is in an organization that blocks it, which is how new organizations start. Either make the project with a personal Google account that isn't in an organization, or have someone who manages the organization turn off `iam.disableServiceAccountKeyCreation` and `iam.managed.disableServiceAccountKeyCreation` for this one project, in [Organization policies](https://console.cloud.google.com/iam-admin/orgpolicies). [Google explains it here](https://docs.cloud.google.com/organization-policy/manage-baseline-constraints).
