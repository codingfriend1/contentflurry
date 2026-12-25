import { expect, it } from "vitest";
import { emptySlugOut, freeSlug, slugify, withSlug } from "../src/index.ts";

it("makes words the last part of an address", () => {
  expect(slugify("  Café & Crème: it's 5 o’clock! ")).toBe("cafe-creme-its-5-oclock");
  expect(slugify("日本")).toBe("");
});

it("adds a number to a slug that's taken", () => {
  const taken = new Set(["soup", "soup-2"]);
  expect(freeSlug("soup", (s) => taken.has(s))).toBe("soup-3");
  expect(freeSlug("stew", (s) => taken.has(s))).toBe("stew");
});

it("gives a record a slug from its title, unless it has one", () => {
  const how = { called: "Recipe", taken: () => false };
  expect(withSlug({ a: 1 }, { ...how, title: "Pea soup" })).toEqual({ a: 1, slug: "pea-soup" });
  expect(withSlug({ slug: "mine" }, { ...how, title: "Pea soup" })).toEqual({ slug: "mine" });
  expect(withSlug({}, { ...how, title: "日本" })).toEqual({ slug: "recipe" });
  expect(withSlug({}, { ...how, title: " " })).toEqual({});
  expect(emptySlugOut({ slug: "", a: 1 })).toEqual({ a: 1 });
});
