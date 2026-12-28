import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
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
  first.exec("INSERT INTO addresses (type, prefix) VALUES ('posts', 'articles')");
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
     db.exec("INSERT INTO addresses (type, prefix) VALUES ('pages', 'p')");
     console.log("holding");
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
     db.exec("COMMIT");`,
    path,
  ]);
  await once(other.stdout, "data");
  db.exec("INSERT INTO addresses (type, prefix) VALUES ('posts', 'articles')");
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

it("won't open a site from before 0.32.0", () => {
  const path = file();
  const old = openDatabase(path);
  old.exec(`PRAGMA user_version = ${firstVersion - 1}`);
  old.close();
  expect(() => openDatabase(path)).toThrow(expect.objectContaining({ code: "CF-UPD004" }));
});

it("has a new version number whenever the schema changes", () => {
  // Otherwise a site made before the change opens, and fails later at something unrelated. When this
  // fails: add the change to `upgrades`, then run the test again with `-u`.
  const without = schema.replace(/--.*/g, "").replace(/\s+/g, " ");
  const mark = createHash("sha256").update(without).digest("hex").slice(0, 12);
  expect(`${latestVersion} ${mark}`).toMatchInlineSnapshot(`"112 69625b3cc985"`);
});

it("moves comments from items to a table of their own, each as it reads now", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const said = (text: string, more = {}) =>
    JSON.stringify({
      on: "p1",
      replyTo: null,
      member: "m1",
      staff: false,
      name: "Ann",
      text,
      ...more,
    });
  const item = (id: string, columns: string, values: string) =>
    `INSERT INTO documents (id, type, locale, status, created_by, created_at, updated_at, ${columns})
      VALUES ('${id}', 'comments', 'en', 'draft', 'system:comments', '${at}', '${at}', ${values});`;
  const version = (id: string, comment: string, data: string) =>
    `INSERT INTO versions (id, document_id, data, created_by, created_at)
      VALUES ('${id}', '${comment}', '${data}', 'system:comments', '${at}');`;
  old.exec(`
    DROP TABLE comments;
    PRAGMA foreign_keys = OFF;
    ${item("c1", "published_version_id", "'v2'")}
    ${version("v1", "c1", said("First words"))}
    ${version("v2", "c1", said("Second words", { editedAt: at, tells: "c0" }))}
    ${item("c2", "draft_version_id", "'v3'")}
    ${version("v3", "c2", said("Waiting", { replyTo: "c1", member: null, email: "a@example.com" }))}
    ${item("c3", "published_version_id, deleted_at", `'v4', '${at}'`)}
    ${version("v4", "c3", said("Gone", { member: null, principal: "u1", staff: true, role: "editor" }))}
    PRAGMA user_version = ${firstVersion + 7};
  `);
  old.close();
  const now = openDatabase(path);
  const row = {
    documentId: "p1",
    parentId: null,
    memberId: "m1",
    email: null,
    principalId: null,
    staff: false,
    staffRole: null,
    name: "Ann",
    at,
    editedAt: null,
    removedAt: null,
    tells: null,
  };
  expect(now.comments.every().oldest("at").all()).toEqual([
    { ...row, id: "c1", body: "Second words", status: "shown", editedAt: at, tells: "c0" },
    {
      ...row,
      id: "c2",
      body: "Waiting",
      status: "waiting",
      parentId: "c1",
      memberId: null,
      email: "a@example.com",
    },
    {
      ...row,
      id: "c3",
      body: "Gone",
      status: "removed",
      memberId: null,
      principalId: "u1",
      staff: true,
      staffRole: "editor",
      removedAt: at,
    },
  ]);
  expect(now.documents.every().any() || now.versions.every().any()).toBe(false);
  now.close();
});

it("calls the site's own settings branding, also in the roles that open them, and lets a role that adds redirects change them", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const opens = JSON.stringify([
    { can: ["see"], tables: ["posts", "site"], fields: ["all"] },
    { can: ["see", "create"], tables: ["redirects"], fields: ["all"] },
  ]);
  old.exec(`
    INSERT INTO documents (id, type, locale, status, created_by, created_at, updated_at)
      VALUES ('s1', 'site', 'en', 'published', 'system', '${at}', '${at}');
    INSERT INTO roles (id, name, description, permissions, created_at, updated_at)
      VALUES ('r1', 'Writers', '', '${opens}', '${at}', '${at}');
    INSERT INTO erase_rules (type, field, auto_erase_after_days, required_preservation_days)
      VALUES ('orders', 'email', 30, 'settings.site.taxRecordPreservationDays');
    PRAGMA user_version = ${firstVersion + 1};
  `);
  old.close();
  const now = openDatabase(path);
  expect(now.prepare("SELECT type FROM documents WHERE id = 's1'").get()).toEqual({
    type: "branding",
  });
  const role = now.prepare("SELECT permissions FROM roles").get() as { permissions: string };
  expect(JSON.parse(role.permissions)[0].tables).toEqual(["posts", "branding"]);
  // Replacing a redirect is changing it, which adding them always let them do.
  expect(JSON.parse(role.permissions)[1].can).toEqual(["see", "create", "write"]);
  expect(now.prepare("SELECT required_preservation_days AS d FROM erase_rules").get()).toEqual({
    d: "settings.taxRecordPreservationDays",
  });
  now.close();
});

it("puts the settings that were tables of their own in one record, then drops the tables", () => {
  const path = file();
  const old = openDatabase(path);
  old.exec(`
    CREATE TABLE mail_settings (id INTEGER NOT NULL, host TEXT, port INTEGER, topics TEXT, sign_in INTEGER, PRIMARY KEY (id));
    INSERT INTO mail_settings VALUES (1, 'smtp.example.com', 587, '["comments"]', 1);
    CREATE TABLE record_settings (id INTEGER NOT NULL, place TEXT, years INTEGER, PRIMARY KEY (id));
    INSERT INTO record_settings VALUES (1, 'us', 7);
    PRAGMA user_version = ${firstVersion + 3};
  `);
  old.exec("DROP TABLE settings");
  old.close();
  const now = openDatabase(path);
  const row = now.prepare("SELECT mail, records, offsite FROM settings").get() as Record<
    string,
    string
  >;
  expect(JSON.parse(row.mail as string)).toEqual({
    host: "smtp.example.com",
    port: 587,
    topics: ["comments"],
    signIn: true,
  });
  expect(JSON.parse(row.records as string)).toEqual({ place: "us", years: 7 });
  expect(row.offsite).toBeNull();
  const table = "SELECT count(*) AS n FROM sqlite_master WHERE name = 'mail_settings'";
  expect(now.prepare(table).get()).toEqual({ n: 0 });
  now.close();
});

it("lets every role that could delete things delete them forever", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const role = (id: string, can: string[]) =>
    `INSERT INTO roles (id, name, description, permissions, created_at, updated_at)
      VALUES ('${id}', '${id}', '', '${JSON.stringify([{ can, tables: ["posts"], fields: ["all"] }])}', '${at}', '${at}');`;
  old.exec(`${role("deletes", ["see", "delete"])} ${role("reads", ["see"])}
    PRAGMA user_version = ${firstVersion + 4};`);
  old.close();
  const now = openDatabase(path);
  const opens = (id: string) =>
    JSON.parse(
      (now.prepare("SELECT permissions FROM roles WHERE id = ?").get(id) as { permissions: string })
        .permissions,
    );
  expect(opens("deletes")[1]).toEqual({
    can: ["do"],
    abilities: ["trash.purge"],
    limits: { most: "any", confirm: "none", tell: [] },
  });
  expect(opens("reads")).toHaveLength(1);
  now.close();
});

it("lets every role that could see or change groups still do so", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const role = (id: string, can: string[], table: string) =>
    `INSERT INTO roles (id, name, description, permissions, created_at, updated_at)
      VALUES ('${id}', '${id}', '', '${JSON.stringify([{ can, tables: [table], fields: ["all"] }])}', '${at}', '${at}');`;
  old.exec(`${role("looks", ["see"], "members")} ${role("manages", ["see", "write"], "members")}
    ${role("adds", ["create"], "members")} ${role("writes", ["see", "write"], "posts")}
    PRAGMA user_version = ${firstVersion + 5};`);
  old.close();
  const now = openDatabase(path);
  const given = (id: string) =>
    JSON.parse(
      (now.prepare("SELECT permissions FROM roles WHERE id = ?").get(id) as { permissions: string })
        .permissions,
    ).slice(1);
  const groups = { tables: ["groups"], fields: ["all"], whose: "any", if: true };
  expect(given("looks")).toEqual([{ can: ["see"], ...groups }]);
  expect(given("manages")).toEqual([{ can: ["see", "create", "write", "delete"], ...groups }]);
  expect(given("adds")).toEqual([]);
  expect(given("writes")).toEqual([]);
  now.close();
});

it("keeps one order for each kind as each item's place, with a category's own order folded in", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const doc = (id: string, type: string, data: unknown) => `
    INSERT INTO documents (id, type, locale, status, created_by, created_at, updated_at)
      VALUES ('${id}', '${type}', 'en', 'published', 'system', '${at}', '${at}');
    INSERT INTO versions (id, document_id, data, created_by, created_at)
      VALUES ('v-${id}', '${id}', '${JSON.stringify(data)}', 'system', '${at}');
    UPDATE documents SET published_version_id = 'v-${id}' WHERE id = '${id}';`;
  old.exec(`
    ALTER TABLE documents DROP COLUMN place;
    ${["p1", "p2", "p3", "p4"].map((id) => doc(id, "posts", { title: id })).join("")}
    ${doc("a", "pages", { title: "About" })}
    ${doc("site", "branding", { title: "Bakery", orders: { posts: ["p1", "p2", "p3"], pages: ["a"] } })}
    ${doc("bread", "categories", { name: "Bread", postOrder: ["p3", "p1", "p4", 3] })}
    PRAGMA user_version = ${firstVersion + 4};
  `);
  old.close();
  const now = openDatabase(path);
  const placed = (type: string) =>
    now
      .prepare("SELECT id FROM documents WHERE type = ? AND place IS NOT NULL ORDER BY place")
      .all(type)
      .map((r) => (r as { id: string }).id);
  // The category's posts take the places they had, in its order, and the one it adds goes last.
  expect(placed("posts")).toEqual(["p3", "p2", "p1", "p4"]);
  expect(placed("pages")).toEqual(["a"]);
  now.close();
});

it("forgets the token for Cloudflare, which no longer keeps copies of pages", () => {
  const path = file();
  const old = openDatabase(path);
  old.exec(`
    ALTER TABLE settings ADD COLUMN cdn TEXT;
    INSERT INTO settings (id, records, cdn) VALUES (1, '{"place":"us","years":7}', '{"token":"locked"}');
    PRAGMA user_version = ${firstVersion + 6};
  `);
  old.close();
  const now = openDatabase(path);
  const row = now.prepare("SELECT * FROM settings").get() as Record<string, unknown>;
  expect(row).not.toHaveProperty("cdn");
  expect(row.records).toBe('{"place":"us","years":7}');
  now.close();
});
