---
title: Speed
section: Concepts
order: 4
summary: What makes pages fast, and what we measured.
---
## One blog, on both

| | WordPress | ContentFlurry |
|---|---|---|
| Time to serve an article | 136 ms | 3 ms |
| Articles a second, ten visitors at once | 7 | 428 |
| Size of the article's page | 455 KB | 74 KB |
| Google's Lighthouse score, on a phone | 83 | 100 |

**This is one test that we ran ourselves**, on December 19, 2026: 500 made-up posts and 1,245 comments, one CPU core each. WordPress 7.2 had its default theme and no cache plugin, which would make it faster. Your results depend on your host, theme, plugins and content.

[Run it yourself](https://github.com/codingfriend1/contentflurry/tree/main/scripts/compare-wordpress)

## A real blog

[revelationsingrace.com](https://revelationsingrace.com) moved from WordPress to ContentFlurry. It scored 100 on Google's PageSpeed test, for phones and computers, when we tested it in December 2026.

## Why it's fast

- **Pages are kept ready.** When you change something, only the pages that show it are drawn again.
- **Plain HTML.** There's no JavaScript unless a feature needs it.
- **No outside requests** unless you add them. Fonts come from your own site.
- **Pictures in several sizes**, so a phone gets a small one.

[How it works](/guides/how-it-works#pages-kept-ready)
