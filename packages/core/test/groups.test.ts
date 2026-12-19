import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const refused = expect.objectContaining({ code: "CF-AUTH001" });

let broker: Broker;
let db: ReturnType<typeof openDatabase>;
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-groups-"));
  db = openDatabase(join(dir, "site.db"));
  broker = new Broker({ db, backupDir: join(dir, "backups") });
  broker.principal(owner);
});

const person = (name: string, roles: string[], groups: string[] = []) =>
  broker.acceptInvite(broker.createInvite(owner, { name, roles, groups })).principal;
const group = (name: string, roles: string[], members: string[] = [], by = owner) =>
  broker.saveGroup(by, { name, roles, members });
const now = (p: Principal) => broker.principal(p);
const pageRole = () =>
  broker.saveRole(owner, {
    name: "Page publisher",
    permissions: [
      {
        can: ["create", "write"],
        tables: ["pages"],
        fields: ["all", "published"],
        whose: "any",
        if: true,
      },
    ],
  });

describe("several roles", () => {
  it("adds up what each role allows, and says which one allows it", () => {
    const role = pageRole();
    const sam = person("Sam", ["writer", role]);
    const page = broker.createDraft(owner, "pages", { title: "A", slug: "a" });
    const post = broker.createDraft(owner, "posts", { title: "B", slug: "b" });
    broker.publish(sam, page.id);
    expect(() => broker.publish(sam, post.id)).toThrow(refused);
    const publish = broker
      .checkAccess(owner, { id: sam.id }, page.id)
      .can.find((x) => x.verb === "publish");
    expect(publish).toMatchObject({ allowed: true, permissions: [{ role, applies: true }] });

    broker.setAccess(owner, sam.id, { roles: ["writer"] });
    expect(broker.may(now(sam), "publish", "pages")).toBe(false);
  });

  it("needs at least one role or group", () => {
    expect(() => broker.createInvite(owner, { name: "X" })).toThrow(/at least one/);
    const sam = person("Sam", ["writer"]);
    expect(() => broker.setAccess(owner, sam.id, { roles: [] })).toThrow(/at least one/);
  });

  it("keeps the owner the owner", () => {
    expect(() => broker.setAccess(owner, owner.id, { roles: ["reviewer"] })).toThrow(/needs one/);
  });

  it("asks for a look at drafts by people who can't publish them, whatever their roles", () => {
    const sam = person("Sam", ["writer", pageRole()]);
    broker.createDraft(sam, "pages", { title: "A", slug: "a" });
    broker.createDraft(sam, "posts", { title: "B", slug: "b" });
    expect(broker.needsReview(owner).docs.map((d) => d.doc.type)).toEqual(["posts"]);
  });
});

describe("groups", () => {
  it("gives members its roles until they leave, it changes or it's deleted", () => {
    const sam = person("Sam", ["reviewer"]);
    const kim = person("Kim", ["reviewer"]);
    const id = group("News", ["editor", pageRole()], [sam.id, kim.id]);
    expect(now(sam).roles).toContain("editor");
    expect(broker.people(owner).find((p) => p.id === sam.id)).toMatchObject({
      roles: ["reviewer"],
      groups: [{ id, name: "News" }],
    });
    broker.saveGroup(owner, { id, name: "News", roles: ["writer"], members: [kim.id] });
    expect([now(sam), now(kim)].map((p) => p.roles?.includes("writer"))).toEqual([false, true]);
    broker.deleteGroup(owner, id);
    expect(now(kim).roles).toEqual(["reviewer"]);
  });

  it("lets someone be in several, and have only those", () => {
    const [a, b] = [group("A", ["writer"]), group("B", ["editor"])];
    const sam = person("Sam", [], [a, b]);
    expect(now(sam).roles?.toSorted()).toEqual(["editor", "writer"]);
    broker.deleteGroup(owner, a);
    broker.deleteGroup(owner, b);
    expect(now(sam).roles).toEqual([]);
    expect(broker.may(now(sam), "see", "posts")).toBe(false);
  });

  it("leaves managers to the owner, through a group too", () => {
    const admin = person("Ada", ["manager"]);
    const sam = person("Sam", ["writer"]);
    const admins = group("Admins", ["manager"]);
    const plain = group("Plain", ["editor"]);
    const only = /only the owner/;
    expect(() => group("More", ["manager"], [], admin)).toThrow(only);
    expect(() => broker.setAccess(admin, sam.id, { roles: [], groups: [admins] })).toThrow(only);
    expect(() => broker.createInvite(admin, { name: "X", groups: [admins] })).toThrow(only);
    const join = (id: string, name: string, roles: string[]) =>
      broker.saveGroup(admin, { id, name, roles, members: [sam.id] });
    expect(() => join(admins, "Admins", ["manager"])).toThrow(only);
    expect(() => join(admins, "Admins", ["editor"])).toThrow(only);
    expect(() => join(plain, "Plain", ["manager"])).toThrow(only);
    expect(() => broker.deleteGroup(admin, admins)).toThrow(only);
    // Someone who is an admin only through a group is as protected as any other.
    broker.setAccess(owner, sam.id, { roles: ["writer"], groups: [admins] });
    expect(() => broker.removePerson(admin, sam.id)).toThrow(only);
    expect(() => broker.setAccess(admin, sam.id, { roles: ["reviewer"], groups: [] })).toThrow(
      only,
    );
    const editor = person("Eve", ["editor"]);
    expect(() => group("Mine", ["reviewer"], [editor.id], editor)).toThrow(refused);
  });

  it("doesn't let a manager's old invite into a group that has managers now", () => {
    const admin = person("Ada", ["manager"]);
    const id = group("News", ["editor"]);
    const token = broker.createInvite(admin, { name: "X", roles: ["reviewer"], groups: [id] });
    broker.saveGroup(owner, { id, name: "News", roles: ["manager"], members: [] });
    expect(broker.acceptInvite(token).principal.roles).toEqual(["reviewer"]);
  });

  it("holds on to a role a group uses, and lets go of people who are removed or erased", () => {
    const role = pageRole();
    const sam = person("Sam", ["reviewer"]);
    const id = group("News", [role], [sam.id]);
    expect(broker.roles(owner).find((r) => r.id === role)).toMatchObject({ people: 1, groups: 1 });
    expect(() => broker.deleteRole(owner, role)).toThrow(/1 group has it/);
    broker.removePerson(owner, sam.id);
    expect(broker.groups(owner).find((g) => g.id === id)?.members).toEqual([]);
    broker.erasePerson(owner, sam.id, { choice: "agreed" });
    // A seal is random letters, which can spell any short name.
    const rows = db.prepare("SELECT * FROM audit_log").all();
    const log = JSON.stringify(rows.map((row) => ({ ...(row as object), seal: "" })));
    expect(log).not.toContain("Sam");
  });

  it("isn't changed by restoring a backup", async () => {
    const sam = person("Sam", ["reviewer"]);
    const id = group("News", ["editor"], [sam.id]);
    const before = broker.backup(owner);
    broker.deleteGroup(owner, id);
    await broker.restore(owner, before.name);
    expect(now(sam).roles).toEqual(["reviewer"]);
    expect(broker.groups(owner)).toEqual([]);
  });
});
