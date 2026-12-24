import { expect, it } from "vitest";
import { fitSql, number, table, text } from "../src/index.ts";

const notes = table({
  columns: {
    id: text().key(),
    email: text(),
    votes: number().default(0),
    code: text().unique(),
    kind: text(),
  },
  index: ["kind"],
});

it("makes the whole table when there's none yet", () => {
  expect(fitSql("notes", notes, [])).toContain("CREATE TABLE notes (");
});

it("adds only what it doesn't have yet, which can be empty in the rows already there", () => {
  expect(fitSql("notes", notes, ["id", "email"]).split("\n").filter(Boolean)).toEqual([
    'ALTER TABLE notes ADD COLUMN "votes" INTEGER DEFAULT 0;',
    'ALTER TABLE notes ADD COLUMN "code" TEXT;',
    'CREATE UNIQUE INDEX notes_unique_code ON notes ("code");',
    'ALTER TABLE notes ADD COLUMN "kind" TEXT;',
    'CREATE INDEX IF NOT EXISTS notes_by_kind ON notes ("kind");',
  ]);
});

it("can't add a key to a table that has rows", () => {
  expect(() => fitSql("notes", notes, ["email"])).toThrow(/A key can't be added/);
});
