import { recordsOf } from "@contentflurry/query";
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
