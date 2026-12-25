import { fromRow, openTable, renames, type TableField, toRow } from "@contentflurry/collections";
import { Tables, table, text } from "@contentflurry/query";
import { f } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { openDatabase } from "../src/index.ts";

// How the libraries keep a collection whose fields change while the site runs, in a real database.
const always = table({ columns: { id: text().key() } });

const make = () => {
  const db = openDatabase(":memory:");
  const records = (
    name: string,
    fields: Record<string, TableField>,
    tables = new Tables(db, "t_"),
  ) => tables.records(name, openTable(name, fields, always), renames(fields));
  return { db, tables: new Tables(db, "t_"), records };
};

it("gives a collection a table with a column for each field, and values as they were", () => {
  const { tables, records } = make();
  const fields = { subject: f.text(), seen: f.boolean(), tags: f.json() };
  const said = { subject: "Hi", seen: true, tags: ["a"] };
  const notes = records("plugins.a.note", fields);
  notes.create({ id: "1", ...toRow(fields, said) });
  notes.create({ id: "2", ...toRow(fields, { subject: "Bye" }) });
  expect(fromRow(fields, notes.get({ id: "1" }) ?? {})).toEqual(said);
  expect(fromRow(fields, notes.get({ id: "2" }) ?? {})).toEqual({ subject: "Bye" });
  expect(tables.find()).toEqual(["plugins.a.note"]);
});

it("fits a table when its fields change, and loses nothing", () => {
  const { tables, records } = make();
  records("note", { email: f.text(), old: f.text() }, tables).create({
    id: "1",
    email: "a",
    old: "b",
  });
  const fields = { address: f.text({ renamedFrom: "email" }), more: f.text() };
  expect(records("note", fields, tables).get({ id: "1" })).toEqual({
    id: "1",
    address: "a",
    more: null,
  });
  expect(records("note", { old: f.text() }, tables).get({ id: "1" })?.old).toBe("b");
});

it("moves a table to another name with its indexes, and drops one", () => {
  const { db, tables, records } = make();
  const fields = { topic: f.text({ indexed: true }) };
  records("was", fields, tables).create({ id: "1", topic: "a" });
  tables.move("was", "now");
  expect(records("now", fields, tables).count()).toBe(1);
  expect(tables.has("was")).toBe(false);
  const indexes =
    "SELECT name FROM sqlite_master WHERE tbl_name = 't_now' AND type = 'index' AND sql IS NOT NULL";
  expect(db.ask(indexes)).toEqual([{ name: "t_now_by_topic" }]);
  expect(tables.holdsAny("now")).toBe(true);
  tables.drop("now");
  expect(tables.holdsAny("now")).toBe(false);
});

it("refuses names that can't be a table or a column", () => {
  const { tables, records } = make();
  expect(() => records("a; DROP TABLE x", {})).toThrow("can't be called");
  expect(() => records("note", { id: f.text() })).toThrow("keeps for itself");
  expect(() => records("note", { 'a"b': f.text() })).toThrow("can't be called");
  expect(tables.has("A b")).toBe(false);
});
