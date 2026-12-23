import { describe, expect, it } from "vitest";
import { z } from "zod";
import { didYouMean, nearest, plainIssue } from "../src/index.ts";

describe("guessing what was meant", () => {
  it("finds the nearest name, and leaves what's too far away", () => {
    const names = ["title", "slug", "posts", "categories", "id"];
    expect(nearest("titel", names)).toBe("title");
    expect(nearest("post", names)).toBe("posts");
    expect(nearest("category", names)).toBe("categories");
    expect(nearest("Title", names)).toBe("title");
    expect(nearest("price", names)).toBeUndefined();
    expect(nearest("in", names)).toBeUndefined();
    expect(didYouMean("price", ["a", "b"])).toBe("It has `a`, `b`");
  });

  it("says what's wrong in a file without words only Zod knows", () => {
    const schema = z.strictObject({
      name: z.string(),
      at: z.record(z.string(), z.strictObject({ render: z.boolean().optional() })).default({}),
      size: z.enum(["big", "small"]).optional(),
    });
    const said = (value: unknown) =>
      schema.safeParse(value).error?.issues.map((i) => plainIssue(schema, i));
    expect(said({ nmae: "x", name: "x" })).toEqual([
      "there's nothing called `nmae` here. Did you mean `name`?",
    ]);
    expect(said({ name: "x", at: { a: { rendr: true } } })).toEqual([
      "at.a: there's nothing called `rendr` here. Did you mean `render`?",
    ]);
    expect(said({})).toEqual(["name: it's missing, and has to be text in quotes"]);
    expect(said({ name: 1 })).toEqual(["name: it has to be text in quotes"]);
    expect(said({ name: "x", size: "medium" })).toEqual(['size: it has to be "big" or "small"']);
  });
});

describe("sizes and formats", () => {
  // What the checking library says itself, which nobody filling something in should read.
  const library = /Too (small|big)|expected|Invalid|>=|<=/;
  const schema = z.strictObject({
    name: z.string().min(1).max(5),
    tags: z.array(z.string()).min(1).max(2),
    count: z.number().min(2).max(9),
    site: z.url(),
    email: z.email(),
  });
  const said = (value: unknown) =>
    schema.safeParse(value).error?.issues.map((i) => plainIssue(schema, i)) ?? [];

  it("says what fits, in a sentence", () => {
    expect(said({ name: "", tags: [], count: 1, site: "x", email: "x" })).toEqual([
      "name: it can't be empty",
      "tags: it needs at least one",
      "count: it has to be 2 or more",
      "site: it has to be an address, such as https://example.com",
      "email: it has to be an email address",
    ]);
    expect(
      said({
        name: "abcdefg",
        tags: ["a", "b", "c"],
        count: 10,
        site: "https://a.b",
        email: "a@b.co",
      }),
    ).toEqual([
      "name: it has to have at most 5 characters",
      "tags: it has to have at most 2 items",
      "count: it has to be 9 or less",
    ]);
  });

  it("never lets the library's own words through", () => {
    for (const value of [
      {},
      { name: 5 },
      { name: "x".repeat(9), tags: "a", count: "x", site: 1, email: [] },
    ])
      for (const line of said(value)) expect(line).not.toMatch(library);
  });
});
