# Visits

What can be told from a visit without keeping who it was: where someone came from, on what kind of device, and whether it's a program.

```ts
import { isRobot, visitDevice, visitFrom } from "@contentflurry/visits";

// The page before, what followed the `?` of this one, and the site's own name.
visitFrom("https://www.google.de/", "", "example.com");
// { source: "search", site: "Google", campaign: "", cameFrom: "" }
visitFrom("", "?utm_source=facebook&utm_campaign=spring", "example.com");
// { source: "social", site: "Facebook", campaign: "spring", cameFrom: "" }

visitDevice(userAgent, touch); // "phone", "tablet" or "computer"
isRobot(userAgent); // true for a search engine, a checker or a script
```

- The browser's name and the address someone came from go in, and only a few words that fit many people come out.
- Words from a link are left out when they could stand for one person, such as an email address or a long code.
- `readReport` checks what a script on the page says about one opening: how long, how far down, and where from.
