# errors

Every error an app can answer with, in one list: a code, a plain message, what to do about it, and
the HTTP status. The answer to send is [Problem Details](https://www.rfc-editor.org/rfc/rfc9457).

```ts
import { defineErrors } from "@contentflurry/errors";

const { AppError, isAppError, toProblem } = defineErrors({
  name: "ShopError",
  docs: (code) => `https://shop.example/errors#${code}`,
  codes: {
    "SHOP-001": { status: 404, message: "No {item} is left.", fix: "Choose another {item}." },
  },
});

throw new AppError("SHOP-001", { item: "soup" });
```

- `status` is 400 when it's left out.
- `{name}` in a message or a fix is filled in from what's passed.
- `isAppError(err, "SHOP-")` is true for every code that starts that way.
- `toProblem(err, reference)` answers a known error with its words. Anything else becomes a 500 with
  the reference, and never its message or stack, which can hold secrets.

## Also here

| Export | What it does |
| --- | --- |
| `problemFor(status, detail?, reference?)` | The answer for a status, with plain words |
| `statusMessage(status)` | Those words: a title and what to do next |
| `newReference()` | A short id to put in the log and in the answer, so they can be matched |
| `nearest(word, names)` | The name that was probably meant, for “did you mean…?” |
| `didYouMean(word, names)` | That, as a sentence, or nothing |
| `plainIssue(schema, issue)` | A Zod issue as a sentence: a missing name, a size, a format, a choice |
