import { describe, expect, it } from "vitest";
import { builtInTypes, f, fieldToZod, routeParams, typeToZod } from "../src/index.ts";

describe("schema DSL", () => {
  it("reads route parameters", () => {
    expect(routeParams("/blog/:year/:slug")).toEqual(["year", "slug"]);
  });

  it("rejects unsafe link schemes", () => {
    const url = fieldToZod(f.url({ required: true }));
    expect(url.safeParse("https://example.com").success).toBe(true);
    expect(url.safeParse("/about").success).toBe(true);
    expect(url.safeParse("javascript:alert(1)").success).toBe(false);
  });

  it("builds strict validators for built-in types", () => {
    const post = typeToZod(builtInTypes.post as NonNullable<typeof builtInTypes.post>);
    expect(post.safeParse({ title: "Hi", slug: "hi" }).success).toBe(true);
    expect(post.safeParse({ title: "Hi", slug: "Not A Slug" }).success).toBe(false);
    expect(post.safeParse({ title: "Hi", slug: "hi", extra: 1 }).success).toBe(false);
  });
});
