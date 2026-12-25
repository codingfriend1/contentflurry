# Limits

How often each name may do something, such as ten tries a minute for each visitor.

```ts
import { Limit } from "@contentflurry/limits";

const tries = new Limit({ most: 10, minutes: 1 });

app.post("/sign-in", (c) => {
  const visitor = addressOf(c);
  if (tries.full(visitor)) return c.text("Too many tries. Wait a minute.", 429);
  tries.add(visitor);
  …
});
```

`full` only looks, and `add` counts, so a request can be checked first and counted only when it's one that should count, such as after its signature was checked. It's kept in memory, and holds at most 10,000 names: a flood of made-up ones pushes out the one that was quiet longest instead of filling memory.

An app that already keeps when each thing was done can ask `waitFor({ most: 3, minutes: 60 }, times, now)` instead: how many milliseconds until it may be done again, or `null` when it may be now.
