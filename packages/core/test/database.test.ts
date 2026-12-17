import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { firstVersion, latestVersion, schema } from "../src/data/schema.ts";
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
    DROP TABLE subscriber_mail; DROP TABLE subscriber_hours;
    PRAGMA user_version = ${firstVersion};
  `);
  old.close();
  const now = openDatabase(path);
  expect(all(now)).toEqual(wanted);
  expect(now.prepare("PRAGMA user_version").get()).toEqual({ user_version: latestVersion });
  expect(now.prepare("SELECT prefix FROM addresses").get()).toEqual({ prefix: "articles" });
  now.close();
});

it("has a new version number whenever the schema changes", () => {
  // Otherwise a site made before the change opens, and fails later at something unrelated. When this
  // fails: add the change to `upgrades`, then run the test again with `-u`.
  const without = schema.replace(/--.*/g, "").replace(/\s+/g, " ");
  const mark = createHash("sha256").update(without).digest("hex").slice(0, 12);
  expect(`${latestVersion} ${mark}`).toMatchInlineSnapshot(`"77 a278a51bccb5"`);
});
