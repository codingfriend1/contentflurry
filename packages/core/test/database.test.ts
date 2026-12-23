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

/** The last version before 0.15.0, and what undoes the changes since. Staff teams were called groups until 0.15.0. */
const version0143 = latestVersion - 17;
const before0150 = `
  ALTER TABLE principals DROP COLUMN fields; DROP TABLE used_links; DROP TABLE events; DROP TABLE event_marks; DROP TABLE day_marks; ALTER TABLE popularity DROP COLUMN visits;
  CREATE TABLE votes (plugin TEXT NOT NULL, name TEXT NOT NULL, document_id TEXT NOT NULL, voter TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (plugin, name, document_id, voter));
  ALTER TABLE erase_requests RENAME TO held_for_tax; DROP TABLE erase_rules;
  ALTER TABLE plugins DROP COLUMN role;
  DROP TABLE plugin_storage; ALTER TABLE popularity DROP COLUMN shown; ALTER TABLE popularity ADD COLUMN most_read INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE popularity ADD COLUMN most_liked INTEGER NOT NULL DEFAULT 0; ALTER TABLE popularity ADD COLUMN votes TEXT NOT NULL DEFAULT '{}';
  DROP TABLE placed_widgets; CREATE TABLE plugin_places (plugin TEXT NOT NULL, slot TEXT NOT NULL, place TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (plugin, slot));
  DROP TABLE mail_stops; ALTER TABLE plugin_mail DROP COLUMN person; DROP TABLE users; DROP TABLE "groups"; ALTER TABLE group_members RENAME TO member_levels;
  ALTER TABLE member_levels RENAME COLUMN in_group TO level; ALTER TABLE documents RENAME COLUMN for_group TO level;
  ALTER TABLE teams RENAME TO "groups"; DROP INDEX team_members_by_principal_id;
  ALTER TABLE team_members RENAME COLUMN team_id TO group_id; ALTER TABLE team_members RENAME TO group_members;
  CREATE INDEX group_members_by_principal_id ON group_members (principal_id);
  ALTER TABLE invites RENAME COLUMN team_ids TO group_ids;`;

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

it("brings a site from 0.6.0 up to date, so it's the same as a new one, with everything in it", () => {
  const all = (db: ReturnType<typeof openDatabase>) =>
    db
      .prepare("SELECT name, sql FROM sqlite_master ORDER BY name")
      .all()
      .map((row) =>
        JSON.stringify(row)
          .replace(/(\\n|\s)+/g, " ")
          // SQLite puts quotes around the name of a table that was renamed.
          .replace(/TABLE \\"(\w+)\\"/g, "TABLE $1"),
      );
  const path = file();
  const old = openDatabase(path);
  const wanted = all(old);
  old.exec(`
    ${before0150}
    INSERT INTO addresses (type, prefix) VALUES ('posts', 'articles');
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
    ${before0150}
    DROP TABLE subscriber_settings; DROP TABLE mailings; DROP TABLE subscriber_mail;
    DROP TABLE type_called; ALTER TABLE versions DROP COLUMN edited_at;
    ALTER TABLE plugin_services DROP COLUMN signing_key; DROP TABLE plugin_counts; DROP TABLE plugin_remembered; DROP TABLE plugin_mail; DROP TABLE member_levels; DROP TABLE held_for_tax; DROP TABLE record_settings; ALTER TABLE documents DROP COLUMN level;
    ${String(upgrades[1])
      .split("CREATE TABLE")
      .filter((sql) => /^ (subscriber_settings|mailings|subscriber_mail) /.test(sql))
      .map((sql) => `CREATE TABLE${sql}`)
      .join("")}
    INSERT INTO subscriber_settings VALUES (1, '["posts"]', 'footer', 100, 'News', '', 'Bye');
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
  expect(`${latestVersion} ${mark}`).toMatchInlineSnapshot(`"104 44ec2725ea8d"`);
});

it("calls posts, pages, categories, tags and menus by their plural names, wherever a site keeps one", () => {
  const path = file();
  const old = openDatabase(path);
  const json = (value: unknown) => JSON.stringify(value).replaceAll("'", "''");
  const at = "2026-01-01T00:00:00.000Z";
  old.exec(`
    INSERT INTO documents (id, type, locale, slug, status, created_by, created_at, updated_at)
      VALUES ('a', 'post', 'en', 'hello', 'draft', 'p', '${at}', '${at}'), ('b', 'navigation', 'en', 'main', 'draft', 'p', '${at}', '${at}'),
        ('c', 'menus', 'en', 'lunch', 'draft', 'p', '${at}', '${at}'), ('d', 'book', 'en', 'post', 'draft', 'p', '${at}', '${at}');
    INSERT INTO addresses (type, prefix) VALUES ('post', 'articles');
    INSERT INTO type_called (type, one, many) VALUES ('category', 'Book', 'Books');
    INSERT INTO popularity (document_id, views, reads) VALUES ('a', 5, 3);
    DROP TABLE custom_types;
    CREATE TABLE custom_types (type TEXT NOT NULL PRIMARY KEY, position INTEGER NOT NULL);
    INSERT INTO custom_types (type, position) VALUES ('menus', 1), ('book', 2), ('news', 3), ('film', 4), ('case_study', 5);
    INSERT INTO open_plugin_types (type) VALUES ('film');
    INSERT INTO custom_fields (type, name, field, position)
      VALUES ('page', 'next', '${json({ kind: "reference", to: "post", label: "Next post" })}', 1);
    INSERT INTO rules (id, rule, level) VALUES ('ready:post:summary', '${json({ type: "post", when: [], must: [] })}', 'stop');
    INSERT INTO roles (id, name, description, permissions, created_at, updated_at) VALUES ('mine', 'Mine', 'For a post',
      '${json([{ can: ["see"], tables: ["post", "menus", "images"], fields: ["tag"], if: true }])}', '${at}', '${at}');
    INSERT INTO sensitive_actions (action, decided_at) VALUES ('publish post', '${at}'), ('change design', '${at}');
    INSERT INTO plugins (name, status, approved, updated_at) VALUES ('digest', 'active',
      '${json(["content:read:post", "check:publish:page", "event:content.published:*", "event:content.published:post", "votes:post:post", "email:send"])}', '${at}');
    INSERT INTO plugins (name, status, approved, updated_at) VALUES ('reactions', 'active',
      '${json(["votes:heart:hearts", "votes:like:likes", "votes:stars:stars"])}', '${at}');
    INSERT INTO imports (source, external_id, local_id) VALUES ('w', 'post:1', 'a'), ('w', 'chosen:tag:2', 'b');
    INSERT INTO search (doc_id, type, locale, title, body, names) VALUES ('a', 'post', 'en', 'A post', 'post', '');
    ${before0150}
    INSERT INTO votes (plugin, name, document_id, voter, value) VALUES ('plugin:reactions', 'heart', 'a', 'x', 'yes'),
      ('plugin:reactions', 'stars', 'a', 'x', '5'), ('plugin:reactions', 'heart', 'a', 'old-1', 'yes'), ('plugin:reactions', 'heart', 'a', 'old-2', 'yes'),
      ('plugin:reactions', 'like', 'a', 'x', 'yes'), ('plugin:other', 'heart', 'a', 'x', 'yes');
    INSERT INTO plugin_places VALUES ('reactions', 'content', '', 0), ('contact', 'footer', 'top', 1), ('shop', 'cart', 'footer', 0);
    INSERT INTO versions (id, document_id, data, created_by, created_at) VALUES ('va', 'a', '${json({ title: "A", body: { type: "plugin", attrs: { plugin: "reactions", piece: "content" } } })}', 'p', '${at}');
    PRAGMA user_version = ${version0143};
  `);
  old.close();
  const seen: unknown[] = [];
  const now = openDatabase(path, (before) => {
    seen.push(before.prepare("SELECT type FROM documents WHERE id = 'a'").get()?.type);
  });
  expect(seen).toEqual(["post"]);
  const all = (sql: string) =>
    now
      .prepare(sql)
      .all()
      .map((row) => Object.values(row).join(" "));
  expect(all("SELECT type, slug FROM documents ORDER BY id")).toEqual([
    "posts hello",
    "menus main",
    "other_menus lunch",
    "books post",
  ]);
  expect(all("SELECT type, prefix FROM addresses")).toEqual([
    "posts articles",
    "other_menus menuses",
    "news newses",
  ]);
  expect(all("SELECT type, many FROM type_called")).toEqual(["categories Books"]);
  expect(all("SELECT type, one, many FROM custom_types ORDER BY position")).toEqual([
    "other_menus Menus Menuses",
    "books Book Books",
    "news News Newses",
    "film Film Films",
    "case_studies Case study Case studies",
  ]);
  expect(now.customFields.all()).toMatchObject([
    { type: "pages", field: { to: "posts", label: "Next post" } },
  ]);
  expect(now.rules.all()).toMatchObject([{ id: "ready:posts:summary", rule: { type: "posts" } }]);
  expect(now.roles.find({ id: "mine" }).first()).toMatchObject({
    description: "For a post",
    permissions: [{ tables: ["posts", "other_menus", "images"], fields: ["tag"] }],
  });
  expect(all("SELECT action FROM sensitive_actions ORDER BY action")).toEqual([
    "change design",
    "publish posts",
  ]);
  expect(now.plugins.find({ name: "digest" }).first()?.approved).toEqual([
    `allow:${json({ can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: { published: true } })}`,
    "check:publish:pages",
    "event:content.published:*",
    "event:content.published:posts",
    "insights:post:browser:post",
    "people:email:owner",
  ]);
  expect(now.plugins.find({ name: "reactions" }).first()?.approved).toEqual([
    "insights:hearts:browser:Hearts",
    "insights:thumbs:browser:Likes",
    "insights:stars:browser:Stars",
  ]);
  expect(all("SELECT plugin, name, mark, choice FROM event_marks ORDER BY plugin, name")).toEqual([
    "plugin:other heart x ",
    "plugin:reactions hearts x ",
    "plugin:reactions stars x 5",
    "plugin:reactions thumbs x ",
  ]);
  // Nothing says when those were, and what came from another site is one number.
  expect(
    all("SELECT name, day, part, choice, value FROM events WHERE plugin = 'plugin:reactions'"),
  ).toEqual(["hearts    1", "hearts old   2", "stars    1", "stars  choice 5 1", "thumbs    1"]);
  expect(now.popularity.all()).toEqual([
    { documentId: "a", views: 5, visits: 0, reads: 3, shown: {} },
  ]);
  expect(all("SELECT external_id FROM imports ORDER BY external_id")).toEqual([
    "chosen:tags:2",
    "post:1",
  ]);
  expect(all("SELECT type, title, body FROM search")).toEqual(["posts A post post"]);
  expect(now.placedWidgets.oldest("position").all()).toMatchObject([
    { plugin: "reactions", id: "best", widget: "best", area: "", position: 0, options: {} },
    { plugin: "shop", id: "cart", widget: "cart", area: "footer", position: 0 },
    { plugin: "contact", id: "form", widget: "form", area: "top", position: 1 },
  ]);
  expect(now.versions.find({ documentId: "a" }).first()?.data.body).toMatchObject({
    attrs: { plugin: "reactions", piece: "best" },
  });
  now.close();
});

it("gives fields a site added another name when every item has that word now", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const json = (value: unknown) => JSON.stringify(value);
  const add = (id: string, type: string, data: object) =>
    old.exec(`
      INSERT INTO documents (id, type, locale, slug, status, created_by, created_at, updated_at)
        VALUES ('${id}', '${type}', 'en', '${id}', 'draft', 'p', '${at}', '${at}');
      INSERT INTO versions (id, document_id, data, created_by, created_at)
        VALUES ('v${id}', '${id}', '${json(data)}', 'p', '${at}');`);
  add("a", "post", { title: "A", status: "To read", related: ["b"] });
  add("b", "page", { title: "B", status: "Mine" });
  old.exec(`
    INSERT INTO custom_fields (type, name, field, position) VALUES
      ('post', 'status', '${json({ kind: "text", label: "Status" })}', 1), ('post', 'status_value', '${json({ kind: "text", label: "Other" })}', 2),
      ('post', 'related', '${json({ kind: "reference", to: "page", many: true, label: "Related" })}', 3);
    INSERT INTO refs (from_document_id, from_version_id, field_path, to_id) VALUES ('a', 'va', 'related', 'b');
    INSERT INTO rules (id, rule, level) VALUES ('r', '${json({ type: "post", when: [{ field: "status", op: "is", value: "status" }], must: [{ field: "related", op: "filled" }, { check: "summary" }] })}', 'stop');
    INSERT INTO roles (id, name, description, permissions, created_at, updated_at) VALUES ('mine', 'Mine', '',
      '${json([{ can: ["see"], tables: ["post"], fields: ["status", "title"], whose: "any", if: { status: "To read" } }])}', '${at}', '${at}');
    ${before0150}
    PRAGMA user_version = ${version0143};`);
  old.close();
  const now = openDatabase(path);
  expect(now.customFields.oldest("position").all()).toMatchObject([
    { name: "status_value_2", field: { label: "Status" } },
    { name: "status_value" },
    { name: "related_value" },
  ]);
  expect(now.versions.find({ id: "va" }).first()?.data).toEqual({
    title: "A",
    status_value_2: "To read",
    related_value: ["b"],
  });
  // A page never had such a field from this site, so what's there isn't touched.
  expect(now.versions.find({ id: "vb" }).first()?.data).toEqual({ title: "B", status: "Mine" });
  expect(now.prepare("SELECT field_path FROM refs").all()).toEqual([
    { field_path: "related_value" },
  ]);
  expect(now.rules.all()).toMatchObject([
    {
      rule: {
        when: [{ field: "status_value_2", value: "status" }],
        must: [{ field: "related_value" }, { check: "summary" }],
      },
    },
  ]);
  expect(now.roles.find({ id: "mine" }).first()?.permissions).toMatchObject([
    { fields: ["status_value_2", "title"], if: { status_value_2: "To read" } },
  ]);
  now.close();
});

it("makes teams of staff groups, and groups of member levels, with who's in them", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  old.exec(`
    ${before0150}
    INSERT INTO "groups" (id, kind, name, description, created_at, updated_at) VALUES ('group:1', 'region', 'South', '', '${at}', '${at}');
    INSERT INTO group_members (group_id, principal_id, added_at) VALUES ('group:1', 'p', '${at}');
    INSERT INTO role_holders (holder, role) VALUES ('group:1', 'writer');
    INSERT INTO member_levels (email, level, until, by, at) VALUES ('sam@example.com', 'donations/supporter', NULL, 'plugin:donations', '${at}');
    INSERT INTO documents (id, type, locale, slug, status, audience, level, created_by, created_at, updated_at)
      VALUES ('a', 'posts', 'en', 'a', 'draft', 'members', 'donations/supporter', 'p', '${at}', '${at}');
    PRAGMA user_version = ${version0143};`);
  old.close();
  const now = openDatabase(path);
  expect(now.teams.every().all()).toMatchObject([{ id: "group:1", kind: "region", name: "South" }]);
  expect(now.teamMembers.every().all()).toMatchObject([{ teamId: "group:1", principalId: "p" }]);
  expect(now.groupMembers.every().all()).toMatchObject([
    { email: "sam@example.com", inGroup: "donations:supporter", by: "plugin:donations" },
  ]);
  expect(now.documents.find({ id: "a" }).first()?.forGroup).toBe("donations:supporter");
  expect(now.groups.every().all()).toEqual([]);
  now.close();
});

it("goes back to the site's own theme when one written the old way was in use", () => {
  const path = file();
  const old = openDatabase(path);
  const add = (id: string, kind: string, name: string, status: string) =>
    `INSERT INTO extension_versions (id, kind, name, files, note, status, created_by, created_at)
     VALUES ('${id}', '${kind}', '${name}', '{}', '', '${status}', 'p', '2026-01-01T00:00:00.000Z');`;
  old.exec(`${before0150}
    ${add("a", "theme", "site", "active")} ${add("b", "theme", "site", "proposed")} ${add("c", "plugin", "shop", "active")}
    PRAGMA user_version = ${version0143};`);
  old.close();
  const now = openDatabase(path);
  const versions = now.extensionVersions.every().oldest("id").all();
  expect(versions.map((v) => v.status)).toEqual(["retired", "proposed", "active"]);
  now.close();
});

it("leaves a site as it was when it can't be backed up before an update", () => {
  const path = file();
  const old = openDatabase(path);
  old.exec(`INSERT INTO addresses (type, prefix) VALUES ('post', 'articles');
    ${before0150}
    PRAGMA user_version = ${version0143}`);
  old.close();
  expect(() =>
    openDatabase(path, () => {
      throw new Error("the disk is full");
    }),
  ).toThrow("the disk is full");
  const now = openDatabase(path);
  expect(now.prepare("SELECT type FROM addresses").all()).toEqual([{ type: "posts" }]);
  now.close();
});

it("moves the order of all posts in with the order of each other type", () => {
  const path = file();
  const old = openDatabase(path);
  const at = "2026-01-01T00:00:00.000Z";
  const version = (id: string, doc: string, data: unknown) =>
    `INSERT INTO versions (id, document_id, data, created_by, created_at) VALUES ('${id}', '${doc}', '${JSON.stringify(data)}', 'p', '${at}');`;
  old.exec(`
    INSERT INTO documents (id, type, locale, status, created_by, created_at, updated_at)
      VALUES ('s', 'site', 'en', 'draft', 'p', '${at}', '${at}'), ('c', 'categories', 'en', 'draft', 'p', '${at}', '${at}');
    ${version("v1", "s", { title: "A", postOrder: ["a", "b"], orders: { pages: ["p"] } })}
    ${version("v2", "s", { title: "A", postOrder: ["b"] })}
    ${version("v3", "s", { title: "A", postOrder: null })}
    ${version("v4", "c", { name: "Bread", postOrder: ["a"] })}
    DROP TABLE used_links; ALTER TABLE principals DROP COLUMN fields;
    PRAGMA user_version = ${latestVersion - 3};
  `);
  old.close();
  const now = openDatabase(path);
  const data = (id: string) =>
    JSON.parse(
      (now.prepare("SELECT data FROM versions WHERE id = ?").get(id) as { data: string }).data,
    );
  expect(data("v1")).toEqual({ title: "A", orders: { pages: ["p"], posts: ["a", "b"] } });
  expect(data("v2")).toEqual({ title: "A", orders: { posts: ["b"] } });
  expect(data("v3")).toEqual({ title: "A" });
  // A category's order of its posts is its own.
  expect(data("v4")).toEqual({ name: "Bread", postOrder: ["a"] });
  now.close();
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
