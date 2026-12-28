# Time zones

Between a moment and what the clock on the wall shows somewhere, with nothing but Node.

```ts
import { fromZoned, toZoned } from "@contentflurry/time-zones";

toZoned("2026-07-01T07:00:00Z", "Europe/Amsterdam"); // "2026-07-01T09:00", the way a date box wants it
fromZoned("2026-07-01T09:00", "Europe/Amsterdam"); // the Date that is 07:00 in UTC
```

- `isTimeZone(name)` says whether there is one, and `timeZones()` lists them all, with how far ahead of UTC each is.
- `zoneOffset(zone, at)` is the minutes ahead of UTC at a moment.
- `zoneChanges(zone)` lists when the clock changed since 1990 and will in the next two years, for code that runs where there's no time zone data.
