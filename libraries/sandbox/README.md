# Sandbox

Runs code you didn't write: in QuickJS compiled to WebAssembly, in a thread of its own. Inside there are no files, network, environment or processes, only what you hand in.

```ts
import { runInSandbox } from "@contentflurry/sandbox";

const html = await runInSandbox({
  entry: `import { greet } from "recipe:greet.js";
    globalThis.__cf_result = greet(JSON.parse(__cf_input).name);`,
  modules: { "recipe:greet.js": "export const greet = (n) => `Hello, ${n}`;" },
  host: (name, args) => null, // what __cf_call(name, json) answers
  input: { name: "Ana" },
  space: { name: "recipe", allowed: "nothing" }, // for its file names and messages
  limits: { timeoutMs: 2000, memoryBytes: 64 * 1024 * 1024 },
});
```

The code gives back one string, in `globalThis.__cf_result`.

| | |
|-|-|
| `modules` | All it can import. Its own files are named `<space>:<path>`, such as `recipe:greet.js` |
| `host(name, args)` | `__cf_call(name, json)` inside, answered at once. It returns `{"value":…}` or `{"error":…}` as JSON |
| `later(name, args)` | `await __cf_ask(name, json)` inside, for something that takes a while. Waiting doesn't count towards its time |
| `limits` | `timeoutMs`: how long the code itself may work (time the computer gives others doesn't count). `clockMs`: the most on the clock. `memoryBytes` |
| `shared` | Whether it may import the modules every thread got once, see below |
| `hint(message)` | Something to add to an error, such as what to do about it |

`runInSandboxNow` is the same without waiting, for code that asks for nothing `later`.

## Once for every run

```ts
sandboxThreads({
  shared: () => ({ preact: preactSource }), // too big to send each time
  shown: (err) => err instanceof MyAppError, // which errors the code may read
});
```

When `host` throws, the code inside only sees the message of an error `shown` allows. Any other is "a server error", so the app's own messages and secrets stay out. If the run then fails, its error has the real one as its `cause`, for your log.

## Limits and threads

Each run gets a new runtime, so nothing is left from the one before. At the limit QuickJS stops the code; if it can't, because it's in the middle of something built in, the thread is ended and a new one starts. One thread is always ready, and a second stays a minute after it was needed. Runs that wait for `later` each keep a thread, so 16 go at once and the rest wait their turn.
