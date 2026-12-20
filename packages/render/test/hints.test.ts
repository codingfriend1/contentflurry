import { expect, it } from "vitest";
import { withHint } from "../src/hints.ts";

it("says what to use in place of what a sandbox doesn't have", () => {
  expect(withHint("'fetch' is not defined", "plugin")).toMatch(/services\.mailer/);
  expect(withHint("'fetch' is not defined", "theme")).toBe("'fetch' is not defined");
  expect(withHint("'document' is not defined", "plugin")).toMatch(/interactive/);
  expect(withHint("'constructor' is not defined", "plugin")).toBe("'constructor' is not defined");
  expect(withHint("not a function")).toMatch(/missing `await`/);
  expect(withHint("out of soup")).toBe("out of soup");
});
