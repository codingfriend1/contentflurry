import { fieldToZod } from "@contentflurry/collections/validation";
import { describe, expect, it } from "vitest";
import { f, routeParams, type, typeToZod } from "../src/index.ts";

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

  it("builds strict validators for a kind", () => {
    const post = typeToZod(
      type.collection({
        route: "/blog/:slug",
        fields: {
          title: f.text({ required: true }),
          slug: f.slug({ from: "title", required: true }),
        },
      }),
    );
    expect(post.safeParse({ title: "Hi", slug: "hi" }).success).toBe(true);
    expect(post.safeParse({ title: "Hi", slug: "Not A Slug" }).success).toBe(false);
    expect(post.safeParse({ title: "Hi", slug: "hi", extra: 1 }).success).toBe(false);
  });
});
