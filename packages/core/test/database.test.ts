import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openDatabase } from "../src/index.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "cf-database-")), "site.db");

it("opens a site again with everything in it", () => {
  const path = file();
  const first = openDatabase(path);
  first.exec("INSERT INTO addresses (type, prefix) VALUES ('post', 'articles')");
  first.close();
  const again = openDatabase(path);
  expect(again.prepare("SELECT prefix FROM addresses").get()).toEqual({ prefix: "articles" });
  again.close();
});

it.each([
  ["a trial version", 57, "CF-UPD004"],
  ["a newer version", 100_000, "CF-UPD001"],
])("leaves a database from %s as it is, and says what to do", (_, version, code) => {
  const path = file();
  const db = openDatabase(path);
  db.exec(`PRAGMA user_version = ${version}`);
  expect(() => openDatabase(path)).toThrow(expect.objectContaining({ code }));
  expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: version });
  db.close();
});
