import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { firstVersion, latestVersion, schema, upgrades } from "../src/data/schema.ts";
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

it("waits for another program writing to the same site instead of failing at once", async () => {
  const path = file();
  const db = openDatabase(path);
  // A second program, such as another copy of the site the host started, holds the write lock briefly.
  const other = spawn(process.execPath, [
    "-e",
    `const { DatabaseSync } = require("node:sqlite");
     const db = new DatabaseSync(process.argv[1]);
     db.exec("BEGIN IMMEDIATE");
     db.exec("INSERT INTO addresses (type, prefix) VALUES ('page', 'p')");
     console.log("holding");
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
     db.exec("COMMIT");`,
    path,
  ]);
  await once(other.stdout, "data");
  db.exec("INSERT INTO addresses (type, prefix) VALUES ('post', 'articles')");
  await once(other, "exit");
  expect(db.prepare("SELECT count(*) AS n FROM addresses").get()).toEqual({ n: 2 });
  db.close();
});

it("makes a new site once when two programs open it at the same moment", async () => {
  const path = file();
  // Makes the whole site while this one waits, as another copy that started first would.
  const other = spawn(process.execPath, [
    "-e",
    `const { DatabaseSync } = require("node:sqlite");
     const db = new DatabaseSync(process.argv[1]);
     db.exec("PRAGMA journal_mode = WAL; BEGIN IMMEDIATE");
     db.exec(process.argv[2]);
     db.exec("PRAGMA user_version = " + process.argv[3]);
     console.log("holding");
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
     db.exec("COMMIT");`,
    path,
    schema,
    String(latestVersion),
  ]);
  await once(other.stdout, "data");
  const db = openDatabase(path);
  expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: latestVersion });
  db.close();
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

it("brings a site from 0.6.0 up to date, so it's the same as a new one, with everything in it", () => {
  const all = (db: ReturnType<typeof openDatabase>) =>
    db
      .prepare("SELECT name, sql FROM sqlite_master ORDER BY name")
      .all()
      .map((row) => JSON.stringify(row).replace(/(\\n|\s)+/g, " "));
  const path = file();
  const old = openDatabase(path);
  const wanted = all(old);
  old.exec(`
    INSERT INTO addresses (type, prefix) VALUES ('post', 'articles');
    DROP TABLE view_settings; DROP TABLE views; DROP TABLE views_left_out; DROP TABLE popularity;
    DROP TABLE subscriber_settings; DROP TABLE subscribers; DROP TABLE mailings;
    DROP TABLE subscriber_mail; DROP TABLE subscriber_hours; DROP TABLE type_called;
    ALTER TABLE versions DROP COLUMN edited_at; ALTER TABLE plugin_services DROP COLUMN signing_key;
    DROP TABLE plugin_counts; DROP TABLE plugin_remembered; DROP TABLE plugin_mail; DROP TABLE member_levels; DROP TABLE held_for_tax; DROP TABLE record_settings; ALTER TABLE documents DROP COLUMN level;
    PRAGMA user_version = ${firstVersion};
  `);
  old.close();
  const now = openDatabase(path);
  expect(all(now)).toEqual(wanted);
  expect(now.prepare("PRAGMA user_version").get()).toEqual({ user_version: latestVersion });
  expect(now.prepare("SELECT prefix FROM addresses").get()).toEqual({ prefix: "articles" });
  now.close();
});

it("keeps the list and its settings when their emails get a look and a time", () => {
  const path = file();
  const old = openDatabase(path);
  old.exec(`
    DROP TABLE subscriber_settings; DROP TABLE mailings; DROP TABLE subscriber_mail;
    DROP TABLE type_called; ALTER TABLE versions DROP COLUMN edited_at;
    ALTER TABLE plugin_services DROP COLUMN signing_key; DROP TABLE plugin_counts; DROP TABLE plugin_remembered; DROP TABLE plugin_mail; DROP TABLE member_levels; DROP TABLE held_for_tax; DROP TABLE record_settings; ALTER TABLE documents DROP COLUMN level;
    ${upgrades[1]
      ?.split("CREATE TABLE")
      .filter((sql) => /^ (subscriber_settings|mailings|subscriber_mail) /.test(sql))
      .map((sql) => `CREATE TABLE${sql}`)
      .join("")}
    INSERT INTO subscriber_settings VALUES (1, '["post"]', 'footer', 100, 'News', '', 'Bye');
    INSERT INTO mailings VALUES ('a', 'sent', '2026-01-01', 3, 2);
    PRAGMA user_version = ${firstVersion + 2};
  `);
  old.close();
  const now = openDatabase(path);
  expect(
    now.prepare("SELECT per_day, send_at, footer, logo FROM subscriber_settings").get(),
  ).toEqual({ per_day: 100, send_at: "", footer: "Bye", logo: 1 });
  expect(now.prepare("SELECT * FROM mailings").get()).toEqual({
    document_id: "a",
    status: "sent",
    starts_at: "2026-01-01",
    email: null,
    total: 3,
    sent: 2,
  });
  now.close();
});

it("has a new version number whenever the schema changes", () => {
  // Otherwise a site made before the change opens, and fails later at something unrelated. When this
  // fails: add the change to `upgrades`, then run the test again with `-u`.
  const without = schema.replace(/--.*/g, "").replace(/\s+/g, " ");
  const mark = createHash("sha256").update(without).digest("hex").slice(0, 12);
  expect(`${latestVersion} ${mark}`).toMatchInlineSnapshot(`"87 c3cc4c4d0670"`);
});
