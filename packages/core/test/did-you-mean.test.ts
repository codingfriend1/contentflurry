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
