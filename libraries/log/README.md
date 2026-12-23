# log

Log lines with secrets hidden, and a short list of recent errors to show the owner.

```ts
import { createLogger } from "@contentflurry/log";

const log = createLogger({ level: "info" });
log.info("Order paid", { order: 42, token: "abc" }); // token is written as [hidden]

const forOrders = log.child({ area: "orders" }); // every line also says area: "orders"
```

- Lines go to stderr, so stdout stays free for a command's own output.
- `format: "json"` writes one object per line, for a host's log collector. `"pretty"` is for a
  terminal. `logFormatFor(env, tty)` picks one, and `LOG_FORMAT` in `env` chooses.
- A field whose name sounds secret (`password`, `token`, `cookie`, `apiKey`…) is never written.
  Tokens and email addresses inside text are replaced too, so a careless log call can't leak them.

## Recent errors

```ts
import { ErrorLog, keepErrors } from "@contentflurry/log";

const errors = new ErrorLog("data/errors.json");
const logged = keepErrors(log, errors); // log.error(…) is also kept in the list

errors.list(); // newest first; the same problem is counted, not repeated
```

An error is kept for 30 days after it last happened, and the list holds at most 100. What's kept is
scrubbed the same way as the log, and the home folder is written as `~`.

## Also here

| Export | What it does |
| --- | --- |
| `errorFields(err)` | An error's message and stack, with what caused it |
| `logCrashes(log, app)` | Writes an error nothing caught to the log, then stops |
| `keepCrashes(errors, what?)` | Also keeps that error in the list, before Node stops |
| `redact(value)`, `redactText(text)` | The scrubbing, on its own |
