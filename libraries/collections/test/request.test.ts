import { expect, it } from "vitest";
import { chosenFields, readOptions, upsertQuery } from "../src/index.ts";

const wrong = (reason: string) => new Error(reason);

it("reads what a list is asked", () => {
  expect(readOptions({}, wrong)).toEqual({ query: {}, sort: [] });
  const asked = { query: { a: 1 }, sort: { b: -1, c: 1 }, limit: 0, skip: 2 };
  expect(readOptions(asked, wrong)).toEqual({ ...asked, sort: Object.entries(asked.sort) });
});

it("refuses anything that isn't what it should be", () => {
  const refused = (options: Record<string, unknown>, says: string) =>
    expect(() => readOptions(options, wrong)).toThrow(says);
  refused({ query: [] }, "`query` isn't an object");
  refused({ query: null }, "`query` isn't an object");
  refused({ sort: "title" }, "`sort` isn't an object");
  refused({ sort: { title: "asc" } }, "`sort.title` is 1 or -1");
  for (const n of [-1, 1.5, "2", Number.NaN, Number.POSITIVE_INFINITY, null]) {
    refused({ limit: n }, "`limit` isn't a whole number");
    refused({ skip: n }, "`skip` isn't a whole number");
  }
});

it("brings only some fields, or all but some", () => {
  const all = ["title", "text", "slug"];
  expect(chosenFields(undefined, all, wrong)).toBeNull();
  expect(chosenFields({ title: true }, all, wrong)).toEqual(["title"]);
  expect(chosenFields({ text: false }, all, wrong)).toEqual(["title", "slug"]);
  expect(() => chosenFields({ title: 1 }, all, wrong)).toThrow("says true or false");
});

it("looks for what an upsert can give a new record", () => {
  const read = (which: unknown) => upsertQuery(which, ["id"], wrong);
  expect(read({ query: { slug: "soup" } })).toEqual({ slug: "soup" });
  expect(() => read("a")).toThrow("say what it has");
  expect(() => read({ query: {} })).toThrow("say what it has");
  expect(() => read({ query: { id: "a" } })).toThrow("can't be given its `id`");
  expect(() => read({ query: { slug: { $in: ["a"] } } })).toThrow("plain value");
});
