import { describe, expect, it } from "vitest";
import { serve } from "../src/query/serve.ts";

const ran: unknown[] = [];
const call = serve({
  fields: (name) => (name === "recipes" ? ["title", "slug"] : undefined),
  options: ["query", "limit"],
  unknown: (name) => new Error(`There's no ${name}`),
  wrong: (name, verb, reason) => new Error(`${name}.${verb}: ${reason}`),
  verbs: {
    find: { run: (_c, _r, options) => ran.push(options) },
    revert: { version: true, run: (_c, request) => ran.push(request.version) },
  },
  every: { count: { run: () => 3 } },
});

describe("serve", () => {
  it("answers a request once it's checked", () => {
    call("recipes", "find", { options: { limit: 2 } });
    call("recipes", "revert", { which: "a", version: "v1" });
    expect(ran).toEqual([{ limit: 2 }, "v1"]);
    expect(call("recipes", "count", { every: true })).toBe(3);
  });

  it("refuses what isn't there before anything runs", () => {
    expect(() => call("recipe", "find", {})).toThrow("There's no recipe");
    expect(() => call("recipes", "delete", {})).toThrow("there is no such verb");
    expect(() => call("recipes", "find", { every: true })).toThrow("can't be done to every match");
    expect(() => call("recipes", "toString", {})).toThrow("there is no such verb");
    expect(() => call("recipes", "revert", { which: "a" })).toThrow("say which version");
    expect(() => call("recipes", "find", { options: [] })).toThrow("aren't an object");
  });

  it("says what an option that isn't one was meant to be", () => {
    // Leaving it out would ask for everything.
    expect(() => call("recipes", "find", { options: { slug: "soup" } })).toThrow(
      "What to look for goes in `query`, such as { query: { slug: … } }",
    );
    expect(() => call("recipes", "find", { options: { limt: 2 } })).toThrow(
      "Did you mean `limit`?",
    );
  });
});
