# Jobs

What an app does by itself, now and then: publishing what's scheduled, sending what's waiting, clearing out what's old. All of it ends together, when the app closes.

```ts
import { minutes, startTimers } from "@contentflurry/jobs";

const timers = startTimers({ failed: (name, err) => console.error(`${name} failed`, err) });

// Every 5 minutes, the first time at once. What you get back does it now, or joins the one under way.
const sendNow = timers.every(5 * minutes, "Send the mail", sendWaiting, { after: 0 });

// When the app closes: start nothing more, wait up to 10 seconds for what's under way, then stop.
await timers.finish(10_000);
timers.stop();
```

- One job is never done twice at once.
- One that fails is reported to `failed`, and done again next time.
- `track(promise)` makes `finish` wait for work that was started some other way, such as an email sent after a request.
- `ending` aborts when the app is about to close, and `closing` when it has.
- A timer alone never keeps the program, or a test, running.

Work that has to survive a restart waits in a database instead, in a waiting list of the [query library](../query/README.md), with its tries. These timers are what look at it now and then.
