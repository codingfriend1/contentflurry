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

it("brings a site from 0.31.0 up to date, so it's the same as a new one, with everything in it", () => {
  const all = (db: ReturnType<typeof openDatabase>) =>
    db
      .prepare("SELECT name, sql FROM sqlite_master ORDER BY name")
      .all()
      .map((row) => JSON.stringify(row).replace(/(\\n|\s)+/g, " "));
  const path = file();
  const old = openDatabase(path);
  const wanted = all(old);
  old.exec(`
    ALTER TABLE principals DROP COLUMN fields; DROP TABLE connections; DROP TABLE oauth_clients;
    INSERT INTO addresses (type, prefix) VALUES ('posts', 'articles');
    PRAGMA user_version = ${firstVersion};
  `);
  old.close();
  const now = openDatabase(path);
  expect(all(now)).toEqual(wanted);
  expect(now.prepare("PRAGMA user_version").get()).toEqual({ user_version: latestVersion });
  expect(now.prepare("SELECT prefix FROM addresses").get()).toEqual({ prefix: "articles" });
  now.close();
});

it("won't open a site from before 0.31.0", () => {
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
  expect(`${latestVersion} ${mark}`).toMatchInlineSnapshot(`"104 44ec2725ea8d"`);
});

it("leaves a site as it was when it can't be backed up before an update", () => {
  const path = file();
  const old = openDatabase(path);
  old.exec(
    `ALTER TABLE principals DROP COLUMN fields; DROP TABLE connections; DROP TABLE oauth_clients; PRAGMA user_version = ${firstVersion}`,
  );
  old.close();
  expect(() =>
    openDatabase(path, () => {
      throw new Error("the disk is full");
    }),
  ).toThrow("the disk is full");
  const kept = openDatabase(path);
  const fields = "SELECT count(*) AS n FROM pragma_table_info('principals') WHERE name = 'fields'";
  expect(kept.prepare(fields).get()).toEqual({ n: 1 });
  kept.close();
});

it("gives an AI helper a copy of a role that would now let it trash, share or switch the theme", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const role = (id: string, name: string, permissions: unknown) =>
    `INSERT INTO roles (id, name, description, permissions, created_at, updated_at) VALUES ('${id}', '${name}', '', '${JSON.stringify(permissions)}', '${at}', '${at}');`;
  const editing = {
    can: ["see", "create", "write", "delete"],
    tables: ["posts"],
    fields: ["all", "published"],
    whose: "any",
    if: true,
  };
  const everything = {
    can: ["see", "write"],
    tables: ["all"],
    fields: ["all", "published"],
    whose: "any",
    if: true,
  };
  const reading = { can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: true };
  old.exec(`
    ${role("claude", "Claude", [reading])}
    ${role("editor", "Editor", [editing])}
    ${role("all", "Everything", [everything])}
    INSERT INTO documents (id, type, locale, status, created_by, created_at, updated_at)
      VALUES ('b', 'books', 'en', 'draft', 'p', '${at}', '${at}');
    INSERT INTO principals (id, kind, name, created_at) VALUES
      ('agent:a', 'agent', 'Helper', '${at}'), ('user:u', 'user', 'Ann', '${at}');
    INSERT INTO role_holders (holder, role) VALUES
      ('agent:a', 'claude'), ('agent:a', 'editor'), ('agent:a', 'all'), ('user:u', 'editor');
    ALTER TABLE principals DROP COLUMN fields;
    PRAGMA user_version = ${latestVersion - 1};
  `);
  old.close();
  const now = openDatabase(path);
  const roles = now.prepare("SELECT id, name, permissions FROM roles").all() as {
    id: string;
    name: string;
    permissions: string;
  }[];
  const named = (name: string) => roles.find((r) => r.name === name);
  const holds = (holder: string) =>
    (
      now.prepare("SELECT role FROM role_holders WHERE holder = ? ORDER BY role").all(holder) as {
        role: string;
      }[]
    ).map((r) => named(roles.find((x) => x.id === r.role)?.name ?? "")?.name);
  expect(named("AI helper")?.id).toBe("claude");
  // A person keeps the role. The helper holds a copy that can't trash.
  expect(holds("user:u")).toEqual(["Editor"]);
  expect(holds("agent:a").sort()).toEqual([
    "AI helper",
    "Editor (for AI helpers)",
    "Everything (for AI helpers)",
  ]);
  expect(JSON.parse(named("Editor (for AI helpers)")?.permissions ?? "")).toEqual([
    { ...editing, can: ["see", "create", "write"] },
  ]);
  // "Everything" becomes each table but themes, and themes without choosing one.
  const all = JSON.parse(named("Everything (for AI helpers)")?.permissions ?? "") as {
    tables: string[];
    fields: string[];
  }[];
  expect(all[0]?.tables).toContain("books");
  expect(all[0]?.tables).not.toContain("themes");
  expect(all[1]).toMatchObject({ tables: ["themes"], fields: ["all"] });
  now.close();
});

it("moves comments into items, each as it was", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  old.exec(`
    INSERT INTO documents (id, type, locale, status, created_by, created_at, updated_at)
      VALUES ('p', 'posts', 'en', 'published', 'u', '${at}', '${at}');
    INSERT INTO comments (id, document_id, member_id, staff, name, body, status, at, edited_at) VALUES
      ('c1', 'p', 'm1', 0, 'Ann', 'Nice', 'shown', '${at}', '2026-01-02T00:00:00.000Z');
    INSERT INTO comments (id, document_id, email, staff, name, body, status, at) VALUES
      ('c2', 'p', 'old@example.com', 0, '', 'Waiting', 'waiting', '${at}');
    INSERT INTO comments (id, document_id, parent_id, principal_id, staff, staff_role, name, body, status, at, removed_at) VALUES
      ('c3', 'p', 'c1', 'u', 1, 'author', '', 'Thanks', 'removed', '${at}', '2026-01-03T00:00:00.000Z');
    ALTER TABLE principals DROP COLUMN fields;
    PRAGMA user_version = ${latestVersion - 1};
  `);
  old.close();
  const now = openDatabase(path);
  const items = now
    .prepare(
      `SELECT d.id, d.locale, d.status, d.deleted_at AS gone, d.published_version_id IS NOT NULL AS live, v.data
       FROM documents d JOIN versions v ON v.document_id = d.id WHERE d.type = 'comments' ORDER BY d.id`,
    )
    .all()
    .map((r) => ({ ...r, data: JSON.parse(String(r.data)) }));
  expect(items).toEqual([
    {
      id: "c1",
      locale: "en",
      status: "published",
      gone: null,
      live: 1,
      data: expect.objectContaining({
        on: "p",
        member: "m1",
        name: "Ann",
        text: "Nice",
        editedAt: "2026-01-02T00:00:00.000Z",
      }),
    },
    {
      id: "c2",
      locale: "en",
      status: "draft",
      gone: null,
      live: 0,
      data: expect.objectContaining({ email: "old@example.com", text: "Waiting" }),
    },
    {
      id: "c3",
      locale: "en",
      status: "published",
      gone: "2026-01-03T00:00:00.000Z",
      live: 1,
      data: expect.objectContaining({ replyTo: "c1", principal: "u", staff: true, role: "author" }),
    },
  ]);
  // The old table stays for one version.
  expect(now.prepare("SELECT count(*) AS n FROM comments").get()).toEqual({ n: 3 });
});
