# Middleware

What a server does to every request before a page sees it, and to the answer on its way out. Each is [Hono](https://hono.dev) middleware.

```ts
import { Hono } from "hono";
import {
  compressAnswers,
  httpsOnly,
  keepNothingPrivate,
  logRequests,
  noteVisitors,
  oneAddress,
  visitorOf,
} from "@contentflurry/middleware";

const app = new Hono();
app.use(noteVisitors(1)); // one proxy with a public address in front, such as a CDN
app.use(logRequests(log));
app.use(httpsOnly("https://garden.example"));
app.use(oneAddress("https://garden.example"));
app.use(compressAnswers());
app.use(keepNothingPrivate());

app.get("/", (c) => c.text(`Hello from ${visitorOf(c)}`));
```

Order matters: the visitor's address comes first, so the log and every limit after it count the right one.

| | |
|-|-|
| `noteVisitors(proxies)` | The real address of each visitor, read from the end of `X-Forwarded-For`. Private addresses are your own proxies; `proxies` says how many public ones to pass over too. `visitorOf(c)` gives it, or `"local"`. A whole IPv6 /64 counts as one visitor |
| `logRequests(log, { path })` | One line per request: method, path without the query, status, time, the shortened address and a request id. Refusals are warnings, failures errors. `path` can hide more, such as the secret part of a link. `requestIdNow()` names the request being answered |
| `httpsOnly(url)` | With an https address, tells browsers to use only https for a year |
| `oneAddress(url)` | Sends the name with or without `www.` to the one in `url`. Other names are left alone, since a host may reach the site by a name of its own |
| `compressAnswers()` | Brotli or gzip for text over 1 KB, and only to someone who sent no cookie or key: compressing a secret next to words a visitor chose can give it away (BREACH) |
| `keepNothingPrivate()` | Tells caches in between to keep only what says `public`, and never a temporary redirect, which can depend on who asked |

`shortIp(ip)` keeps only the start of an address (`203.0.113.0`), to note where trouble came from without keeping who it was. `visitorAddress(forwarded, peer, proxies)` is the reading `noteVisitors` does, for servers without Hono.

Size limits and checking what a request sends aren't here: they depend on who is signed in and which form it is, so the app sets them.
