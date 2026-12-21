---
title: Speed and size
section: Concepts
order: 4
summary: How fast it is, and how much memory and disk space it takes.
---
## One blog, on both

| | WordPress | ContentFlurry |
|---|---|---|
| Time to serve an article | 171 ms | 4 ms |
| Articles a second, ten visitors at once | 6 | 327 |
| Size of the article's page | 455 KB | 74 KB |
| Google's Lighthouse score, on a phone | 83 | 100 |
| Memory | 148 MB, and 489 MB for MySQL | 166 MB |
| Disk space | 164 MB | 52 MB |

**These are tests that we ran ourselves**, on December 21, 2026 (page size and Lighthouse on December 19): 500 made-up posts and 1,245 comments, one CPU core each. WordPress 7.2 had its default theme and no cache plugin, which would make it faster. Your results depend on your host, theme, plugins and content.

- **Memory** is after the speed test. ContentFlurry's database is part of it. WordPress needs MySQL beside it, which had its standard settings and can be set to use less. On shared hosting, MySQL often doesn't count towards your plan, and then WordPress takes a little less.
- **Disk space** is the software and the blog's content, which had no pictures. It leaves out what runs them: PHP, Apache and MySQL, or Node.js.

[Run it yourself](https://github.com/codingfriend1/contentflurry/tree/main/scripts/compare-wordpress)

## A real blog

[revelationsingrace.com](https://revelationsingrace.com) moved from WordPress to ContentFlurry. It scored 100 on Google's PageSpeed test, for phones and computers, when we tested it in December 2026.

## Why it's fast

- **Pages are cached.** When you change something, only the pages that show it are built again.
- **Plain HTML.** There's no JavaScript unless a feature needs it.
- **No outside requests** unless you add them. Fonts come from your own site.
- **Pictures in several sizes**, so a phone gets a small one.

[How it works](/guides/how-it-works#page-cache)
