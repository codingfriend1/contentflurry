import { expect, it } from "vitest";
import { type Related, relatedTo, relation } from "../src/query/related.ts";
import { f } from "../src/schema/define.ts";

const definitions = {
  recipes: { fields: { title: f.text(), cuisines: f.reference("cuisines", { many: true }) } },
  cuisines: { fields: { name: f.text() } },
  menus: { fields: { name: f.text() } },
  reviews: { fields: { about: f.reference("recipes"), also: f.reference("recipes") } },
};

const saved: Record<string, Related[]> = {
  recipes: [
    { id: "r1", title: "Pho", cuisines: ["c2"] },
    { id: "r2", title: "Pad thai", cuisines: ["c1", "c2"] },
    { id: "r3", title: "Toast", cuisines: [] },
  ],
  cuisines: [
    { id: "c1", name: "Thai" },
    { id: "c2", name: "Vietnamese" },
  ],
};

/** A small `find` that counts how often it's asked and knows `$in` and plain values. */
function finder() {
  const asked: string[] = [];
  const find = (collection: string, query: Record<string, unknown>) => {
    asked.push(collection);
    return (saved[collection] ?? []).filter((record) =>
      Object.entries(query).every(([key, wanted]) => {
        const held = [record[key] ?? []].flat();
        const any = (wanted as { $in?: unknown[] }).$in ?? [wanted];
        return held.some((value) => any.includes(value));
      }),
    );
  };
  return { asked, find };
}

it("brings what a link field holds, in its order, with one request for every record", () => {
  const { asked, find } = finder();
  const found = relatedTo(definitions, find, "recipes", saved.recipes ?? [], "cuisines");
  expect(found.get("r2")?.map((c) => c.name)).toEqual(["Thai", "Vietnamese"]);
  expect(found.get("r3")).toEqual([]);
  expect(asked).toEqual(["cuisines"]);
});

it("brings what links back, such as each cuisine's recipes, with one request", () => {
  const { asked, find } = finder();
  const found = relatedTo(definitions, find, "cuisines", saved.cuisines ?? [], "recipes", {
    each: 1,
  });
  expect(found.get("c2")?.map((r) => r.title)).toEqual(["Pho"]);
  expect(found.get("c1")?.map((r) => r.title)).toEqual(["Pad thai"]);
  expect(asked).toEqual(["recipes"]);
});

it("asks each record on its own when one request may have left some out", () => {
  const { asked, find } = finder();
  const found = relatedTo(definitions, find, "cuisines", saved.cuisines ?? [], "recipes", {
    most: 2,
  });
  expect(found.get("c2")?.map((r) => r.title)).toEqual(["Pho", "Pad thai"]);
  expect(asked).toEqual(["recipes", "recipes", "recipes"]);
});

it("says how collections relate, and when it can't tell", () => {
  expect(relation(definitions, "recipes", "cuisines")).toMatchObject({ by: "field", many: true });
  expect(relation(definitions, "cuisines", "recipes")).toEqual({
    by: "linked",
    collection: "recipes",
    field: "cuisines",
  });
  // A layout can be for several collections, so one that doesn't link has none.
  expect(relation(definitions, "menus", "recipes")).toEqual({ by: "none" });
  expect(() => relation(definitions, "recipes", "reviews")).toThrow(/more than one field/);
  expect(() => relation(definitions, "recipes", "cuisinez")).toThrow(/cuisinez/);
});
