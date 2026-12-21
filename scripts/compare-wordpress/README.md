# Compare with WordPress

Builds the same made-up blog in WordPress and in ContentFlurry, then measures how fast each serves it and how much memory and disk space it takes. The numbers on contentflurry.com come from here, and anyone can run it again.

```bash
scripts/compare-wordpress/run.sh /tmp/cf-compare
```

It needs Linux with 4 CPU cores, Node.js 24, Docker with Compose and `taskset`. It takes about three minutes and prints a table like this one, from December 21, 2026, on a GitHub Actions machine:

| | WordPress | ContentFlurry |
| --- | --- | --- |
| First view of an article | 79 ms | 67 ms |
| Home, typical (median) | 82 ms | 1.8 ms |
| Article, typical (median) | 171 ms | 3.6 ms |
| Article, slowest 5% | 220 ms | 12 ms |
| Category, typical (median) | 71 ms | 1.5 ms |
| Article pages per second, 10 at once | 6 | 327 |
| Article HTML | 252 KB | 64 KB |
| Memory, after one page | 75 MB + MySQL 479 MB | 152 MB |
| Memory, after the test | 148 MB + MySQL 489 MB | 166 MB |
| Disk, the software | 143 MB | 40 MB |
| Disk, the blog's content | 21 MB | 12 MB |
| Disk, together | 164 MB | 52 MB |

The [speed guide](https://contentflurry.com/guides/speed) has the same numbers. They differ a little each time.

## What it does

1. `seed.ts` writes a WordPress export file: 500 posts, 1,245 comments, 12 categories, 40 tags and 5 pages. The words come from a seeded generator, so every run writes the same file.
2. ContentFlurry is built and installed as npm does it, and imports that file with `contentflurry import`, with the Editorial theme. `prepare-contentflurry.ts` turns on comments, so article pages show them as WordPress does.
3. WordPress 7.2 and MySQL 8.4 start in Docker (`compose.yaml`), with the default theme and no cache plugin. `load-wordpress.php` loads the same file, as the WordPress Importer plugin would.
4. Each site gets one CPU core: ContentFlurry core 0, WordPress and MySQL together core 1. `measure.ts` runs from cores 2 and 3.

`measure.ts` asks both sites for the same pages: 30 articles nobody has opened yet (the first view, which ContentFlurry has to draw), then the home page, the article with the most comments and a category page 100 times each, then that article from 10 visitors at once for 10 seconds.

Memory is what each keeps for itself, with shared memory split between the programs that share it (Pss). Reading it needs `sudo`.

Disk space is the software and the blog's content: WordPress's folder and its tables in MySQL, or `node_modules` and the `data` folder. It leaves out PHP, Apache, MySQL's own files and Node.js. The blog has no pictures.

## Page weight and Lighthouse

These come from a browser, so they aren't in the script. With both sites still running:

```bash
npx lighthouse http://127.0.0.1:8081/<article>/ --blocked-url-patterns='*gravatar.com*'
npx lighthouse http://127.0.0.1:8082/<article>
```

On December 19, 2026, the article with the most comments scored 83 for performance on a phone in WordPress (main content after 4.8 s, 455 KB) and 100 in ContentFlurry (0.9 s, 74 KB, no JavaScript). WordPress also asks Gravatar for each commenter's picture; blocking those makes WordPress look slightly better than it would online.

## What it doesn't show

WordPress sites often add a page cache plugin, which brings repeat views much closer. The comparison leaves it out because a stock install has none and because the first view, and every signed-in view, is drawn either way. Adding one is a fair next step.

MySQL has its standard settings, and can be tuned to take less memory. On shared hosting it usually runs outside what a site may use, and WordPress alone takes less memory than ContentFlurry, whose database is part of the site.
