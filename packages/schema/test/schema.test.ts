import { describe, expect, it } from "vitest";
import { f, fieldToZod, routeParams, toTypeDef, type, typeToZod } from "../src/index.ts";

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

describe("toTypeDef", () => {
  it("reads a kind of content written as a plain object", () => {
    const fields = { email: f.email({ required: true }), name: f.text() };
    expect(
      toTypeDef({
        label: "Orders",
        one: "Order",
        titleField: "email",
        url: "/orders/:slug",
        fields,
      }),
    ).toEqual({
      kind: "collection",
      label: "Orders",
      one: "Order",
      title: "email",
      route: "/orders/:slug",
      fields,
    });
  });

  it("makes one that's public without pages, and one there's only one of", () => {
    expect(toTypeDef({ public: true, fields: {} })).toEqual({
      kind: "collection",
      shown: true,
      fields: {},
    });
    expect(toTypeDef({ single: true, fields: {} })).toEqual({ kind: "singleton", fields: {} });
  });
});
