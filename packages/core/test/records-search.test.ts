import { columnOf } from "@contentflurry/collections";
import { createSql, Query, recordsOf, text } from "@contentflurry/query";
import { expect, it } from "vitest";
import { openDatabase } from "../src/index.ts";

// The query library's count and search, on a real table.
function views() {
  const rows = recordsOf(openDatabase(":memory:").savedViews);
  const view = (id: string, name: string, query: string) =>
    rows.create({ id, principalId: "ann", type: "posts", name, query, shared: false });
  view("1", "Cats", "q=sleep");
  view("2", "Dogs", "q=cats");
  view("3", "Sales", "q=50%25 off today_only");
  return rows;
}

it("counts what fits", () => {
  const rows = views();
  expect(rows.count()).toBe(3);
  expect(rows.count([{ id: "1" }, { id: "2" }])).toBe(2);
});

it("searches several fields, whatever the case", () => {
  const rows = views();
  const ids = (found: { id: string }[]) => found.map((n) => n.id).sort();
  expect(ids(rows.search("CAT", ["name", "query"]))).toEqual(["1", "2"]);
  expect(ids(rows.search("cat", ["name", "query"], { query: { id: "2" } }))).toEqual(["2"]);
  // % and _ are the characters, not "anything".
  expect(ids(rows.search("%25", ["query"]))).toEqual(["3"]);
  expect(ids(rows.search("y_o", ["query"]))).toEqual(["3"]);
  expect(rows.search("s%e", ["query"])).toEqual([]);
});

it("finds what starts with any of several words, or with none of them", () => {
  const rows = views();
  const ids = (found: { id: string }[]) => found.map((n) => n.id).sort();
  expect(ids(rows.find({ query: { name: { $startsWith: ["Ca", "Do"] } } }))).toEqual(["1", "2"]);
  expect(ids(rows.find({ query: { name: { $notStartsWith: ["Ca", "Do"] } } }))).toEqual(["3"]);
  // _ is only itself.
  expect(rows.find({ query: { name: { $startsWith: "C_" } } })).toEqual([]);
});

it("leaves out the first ones, for the next page", () => {
  const rows = views();
  const page = rows.find({ sort: { name: 1 }, limit: 1, skip: 1 });
  expect(page.map((n) => n.name)).toEqual(["Dogs"]);
  expect(rows.find({ sort: { name: 1 }, skip: 2 }).map((n) => n.name)).toEqual(["Sales"]);
});

it("looks inside a list, and leaves out what's listed", () => {
  const db = openDatabase(":memory:");
  const image = (id: string, tags: string[]) =>
    db.media.add({
      id,
      filename: `${id}.png`,
      mime: "image/png",
      size: 1,
      hash: id,
      tags,
      open: false,
      createdBy: "user:ann",
      createdAt: "2027-01-01T00:00:00.000Z",
    });
  image("a", ["winter", "hills"]);
  image("b", ["summer"]);
  image("c", []);
  const ids = (found: { id: string }[]) => found.map((m) => m.id).sort();
  expect(ids(db.media.find({ tags: { $has: "hills" } }).all())).toEqual(["a"]);
  expect(ids(db.media.find({ tags: { $has: "hil" } }).all())).toEqual([]);
  expect(ids(db.media.find({ tags: { $hasContaining: "UMM" } }).all())).toEqual(["b"]);
  expect(ids(db.media.find({ id: { $nin: ["a", "b"] } }).all())).toEqual(["c"]);
});

it("sorts by several columns, the first first", () => {
  const rows = views();
  rows.update({ id: "3" }, { shared: true });
  const order = rows.find({ sort: { shared: -1, name: 1 } }).map((v) => v.id);
  expect(order).toEqual(["3", "1", "2"]);
});

it("compares a field's column the way a permission reads the field", () => {
  const db = openDatabase(":memory:");
  const columns = {
    id: text().key(),
    at: columnOf("at", { kind: "datetime" }).optional(),
    tags: columnOf("tags", { kind: "choice", many: true, choices: { a: "A", b: "B" } }).optional(),
  };
  db.exec(createSql("notes", { columns }));
  const notes = recordsOf(new Query(db, "notes", columns));
  notes.create({ id: "1", at: "2026-03-05T03:00:00Z", tags: ["a"] });
  notes.create({ id: "2", at: "2026-03-04T23:00:00-06:00", tags: ["b"] });
  notes.create({ id: "3", at: null, tags: [] });
  const ids = (query: object) =>
    notes
      .find({ query: query as never })
      .map((n) => n.id)
      .sort();
  // Moments, whatever time zone they were written in: 2 is 05:00Z, after 1.
  expect(ids({ at: { $gt: "2026-03-05T04:00:00Z" } })).toEqual(["2"]);
  expect(ids({ tags: "a" })).toEqual(["1"]);
  expect(ids({ tags: { $exists: false } })).toEqual(["3"]);
});
