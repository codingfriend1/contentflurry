import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { fitSql, number, table, text } from "../src/index.ts";

const columnsIn = (db: DatabaseSync, name: string) =>
  (db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[]).map((c) => c.name);

it("makes a table, then adds what it doesn't have yet, keeping its rows", () => {
  const db = new DatabaseSync(":memory:");
  const before = table({ columns: { id: text().key(), email: text() } });
  db.exec(fitSql("notes", before, columnsIn(db, "notes")));
  db.prepare("INSERT INTO notes (id, email) VALUES ('a', 'ann@example.com')").run();
  const after = table({
    columns: {
      id: text().key(),
      email: text(),
      votes: number().default(0),
      code: text().unique(),
      kind: text(),
    },
    index: ["kind"],
  });
  db.exec(fitSql("notes", after, columnsIn(db, "notes")));
  expect(columnsIn(db, "notes")).toEqual(["id", "email", "votes", "code", "kind"]);
  // What was there gets the default, or nothing.
  expect(db.prepare("SELECT * FROM notes").all()).toEqual([
    { id: "a", email: "ann@example.com", votes: 0, code: null, kind: null },
  ]);
  db.prepare("INSERT INTO notes (id, email, code) VALUES ('b', 'ben@example.com', 'x')").run();
  expect(() =>
    db.prepare("INSERT INTO notes (id, email, code) VALUES ('c', 'cy@example.com', 'x')").run(),
  ).toThrow(/UNIQUE/);
  // Again, it has nothing left to do.
  expect(fitSql("notes", after, columnsIn(db, "notes"))).toBe(
    "CREATE INDEX IF NOT EXISTS notes_by_kind ON notes (kind);\n",
  );
});
