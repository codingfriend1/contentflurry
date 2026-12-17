# Security policy

## Report a problem

**[Report it privately on GitHub](https://github.com/codingfriend1/contentflurry/security/advisories/new).** Please don't open a public issue, so there's time to fix it before others know.

Say what someone could do with it, and the steps to see it happen: the version (**Site health → Updates** in the admin), what you did and what came of it. A small plugin, request or file that shows it helps most. Leave out other people's data.

You'll need a free GitHub account. Only the people who maintain ContentFlurry can read your report.

## What happens then

1. We aim to answer within 14 days, and tell you whether we can see it happen too.
2. We fix it in a new version, and keep you posted in the report. Most serious problems come first.
3. Once the new version is out, we publish what was wrong, who it affects and how to update. We name you, unless you'd rather not.

There's no reward in money.

## Which versions get fixes

The newest one on [npm](https://www.npmjs.com/package/contentflurry). ContentFlurry is young, so older versions don't get fixes of their own.

## What counts

Anything that lets someone do or see what they shouldn't. For example:

- A plugin or theme that gets out of its sandbox, does more than the owner approved, or stops the site
- Someone who opens, changes or publishes what their role doesn't allow, or signs in as someone else
- A visitor who gets a script to run on a page, or reads what isn't public
- Claude or an API key that does more than the person it works for
- Anything personal that ends up in a log, a backup or another site where it shouldn't be

These are known, and aren't problems by themselves:

- A plugin sends what it may read to a service it may contact. The owner approves both, and the page says so.
- Someone with access to the server's files can read and change the site.
- A missing header or an old-looking setting, without something someone could do with it.

## Testing

Try it on your own copy: `npx create-contentflurry` makes one in a minute. Please don't test on other people's sites, and don't slow down or fill up [the demo](https://demo.contentflurry.com).

What protects a site today is in the [security guide](https://contentflurry.com/guides/security).
