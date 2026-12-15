import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { migrations } from "../src/data/migrations.ts";
import { Broker, openDatabase, type Principal, type Role } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const refused = expect.objectContaining({ code: "CF-AUTH001" });

let broker: Broker;
let db: ReturnType<typeof openDatabase>;
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-groups-"));
  db = openDatabase(join(dir, "site.db"));
  broker = new Broker({ db, backupDir: join(dir, "backups") });
  broker.principal(owner);
});

const person = (name: string, roles: Role[], groups: string[] = []) =>
  broker.acceptInvite(broker.createInvite(owner, { name, roles, groups })).principal;
const group = (name: string, roles: Role[], members: string[] = [], by = owner) =>
  broker.saveGroup(by, { name, roles, members });
const now = (p: Principal) => broker.principal(p);
const pageRole = () =>
  broker.saveRole(owner, {
    name: "Page publisher",
    permissions: ["content:readDrafts:page", "content:write:page", "content:publish:page"],
  });

describe("several roles", () => {
  it("adds up what each role allows, and says which one allows it", () => {
    const role = pageRole();
    const sam = person("Sam", ["contributor", role]);
    const page = broker.createDraft(owner, "page", { title: "A", slug: "a" });
    const post = broker.createDraft(owner, "post", { title: "B", slug: "b" });
    broker.publish(sam, page.id);
    expect(() => broker.publish(sam, post.id)).toThrow(refused);
    const publish = broker
      .checkAccess(owner, { id: sam.id }, page.id)
      .can.find((x) => x.verb === "publish");
    expect(publish).toMatchObject({ allowed: true, from: [role] });

    broker.setAccess(owner, sam.id, { roles: ["contributor"] });
    expect(broker.may(now(sam), "publish", { type: "page" })).toBe(false);
  });

  it("needs at least one role or group", () => {
    expect(() => broker.createInvite(owner, { name: "X" })).toThrow(/at least one/);
    const sam = person("Sam", ["author"]);
    expect(() => broker.setAccess(owner, sam.id, { roles: [] })).toThrow(/at least one/);
  });

  it("keeps the owner the owner", () => {
    expect(() => broker.setAccess(owner, owner.id, { roles: ["viewer"] })).toThrow(/needs one/);
  });

  it("asks for a look at drafts by people who can't publish them, whatever their roles", () => {
    const sam = person("Sam", ["contributor", pageRole()]);
    broker.createDraft(sam, "page", { title: "A", slug: "a" });
    broker.createDraft(sam, "post", { title: "B", slug: "b" });
    expect(broker.needsReview(owner).docs.map((d) => d.doc.type)).toEqual(["post"]);
  });
});

describe("groups", () => {
  it("gives members its roles until they leave, it changes or it's deleted", () => {
    const sam = person("Sam", ["viewer"]);
    const kim = person("Kim", ["viewer"]);
    const id = group("News", ["editor", pageRole()], [sam.id, kim.id]);
    expect(now(sam).role).toBe("editor");
    expect(broker.people(owner).find((p) => p.id === sam.id)).toMatchObject({
      role: "editor",
      roles: ["viewer"],
      groups: [{ id, name: "News" }],
    });
    broker.saveGroup(owner, { id, name: "News", roles: ["author"], members: [kim.id] });
    expect([now(sam).role, now(kim).role]).toEqual(["viewer", "author"]);
    broker.deleteGroup(owner, id);
    expect(now(kim).roles).toEqual(["viewer"]);
  });

  it("lets someone be in several, and have only those", () => {
    const [a, b] = [group("A", ["contributor"]), group("B", ["editor"])];
    const sam = person("Sam", [], [a, b]);
    expect(now(sam).roles).toEqual(["editor", "contributor"]);
    broker.deleteGroup(owner, a);
    broker.deleteGroup(owner, b);
    expect(now(sam).role).toBeUndefined();
    expect(broker.may(now(sam), "readDrafts", { type: "post" })).toBe(false);
  });

  it("leaves admins to the owner, through a group too", () => {
    const admin = person("Ada", ["admin"]);
    const sam = person("Sam", ["author"]);
    const admins = group("Admins", ["admin"]);
    const plain = group("Plain", ["editor"]);
    const only = /only the owner/;
    expect(() => group("More", ["admin"], [], admin)).toThrow(only);
    expect(() => broker.setAccess(admin, sam.id, { roles: [], groups: [admins] })).toThrow(only);
    expect(() => broker.createInvite(admin, { name: "X", groups: [admins] })).toThrow(only);
    const join = (id: string, name: string, roles: Role[]) =>
      broker.saveGroup(admin, { id, name, roles, members: [sam.id] });
    expect(() => join(admins, "Admins", ["admin"])).toThrow(only);
    expect(() => join(admins, "Admins", ["editor"])).toThrow(only);
    expect(() => join(plain, "Plain", ["admin"])).toThrow(only);
    expect(() => broker.deleteGroup(admin, admins)).toThrow(only);
    // Someone who is an admin only through a group is as protected as any other.
    broker.setAccess(owner, sam.id, { roles: ["author"], groups: [admins] });
    expect(() => broker.removePerson(admin, sam.id)).toThrow(only);
    expect(() => broker.setAccess(admin, sam.id, { roles: ["viewer"], groups: [] })).toThrow(only);
    const editor = person("Eve", ["editor"]);
    expect(() => group("Mine", ["viewer"], [editor.id], editor)).toThrow(refused);
  });

  it("doesn't let an admin's old invite into a group that has admins now", () => {
    const admin = person("Ada", ["admin"]);
    const id = group("News", ["editor"]);
    const token = broker.createInvite(admin, { name: "X", roles: ["viewer"], groups: [id] });
    broker.saveGroup(owner, { id, name: "News", roles: ["admin"], members: [] });
    expect(broker.acceptInvite(token).principal.roles).toEqual(["viewer"]);
  });

  it("holds on to a role a group uses, and lets go of people who are removed or erased", () => {
    const role = pageRole();
    const sam = person("Sam", ["viewer"]);
    const id = group("News", [role], [sam.id]);
    expect(broker.customRoles(owner)[0]).toMatchObject({ people: 1, groups: 1 });
    expect(() => broker.deleteRole(owner, role)).toThrow(/1 group has it/);
    broker.removePerson(owner, sam.id);
    expect(broker.groups(owner).find((g) => g.id === id)?.members).toEqual([]);
    broker.erasePerson(owner, sam.id, { choice: "agreed" });
    const log = JSON.stringify(db.prepare("SELECT * FROM audit_log").all());
    expect(log).not.toContain("Sam");
  });

  it("isn't changed by restoring a backup", async () => {
    const sam = person("Sam", ["viewer"]);
    const id = group("News", ["editor"], [sam.id]);
    const before = broker.backup(owner);
    broker.deleteGroup(owner, id);
    await broker.restore(owner, before.name);
    expect(now(sam).roles).toEqual(["viewer"]);
    expect(broker.groups(owner)).toEqual([]);
  });
});

it("carries over everyone's role, and open invites, from before there could be several", () => {
  const file = join(mkdtempSync(join(tmpdir(), "cf-groups-old-")), "site.db");
  const at = migrations.findIndex((m) => m.includes("CREATE TABLE role_holders"));
  // The same database class, without `openDatabase` bringing the file up to date.
  const Database = db.constructor as new (file: string) => typeof db;
  const old = new Database(file);
  for (const sql of migrations.slice(0, at)) old.exec(sql);
  old.exec(`PRAGMA user_version = ${at};
    INSERT INTO principals (id, kind, name, role, created_at, removed_at) VALUES
      ('user:owner', 'user', 'Owner', 'owner', '2026-01-01', NULL),
      ('user:a', 'user', 'Ann', 'custom:x', '2026-01-01', NULL),
      ('user:b', 'user', 'Bo', 'editor', '2026-01-01', '2026-02-01'),
      ('agent:claude', 'agent', 'Claude', NULL, '2026-01-01', NULL);
    INSERT INTO invites (id, name, role, created_by, created_at, expires_at) VALUES
      ('i', 'Cy', 'author', 'user:owner', '2026-01-01', '2036-01-01');`);
  old.close();
  const upgraded = openDatabase(file);
  const site = new Broker({ db: upgraded, backupDir: tmpdir() });
  expect(site.people(owner).map((p) => [p.name, p.roles])).toEqual([
    ["Owner", ["owner"]],
    ["Ann", ["custom:x"]],
  ]);
  expect(upgraded.prepare("SELECT roles, group_ids FROM invites").get()).toEqual({
    roles: '["author"]',
    group_ids: "[]",
  });
});
