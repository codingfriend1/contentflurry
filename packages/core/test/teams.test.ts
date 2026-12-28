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
  const dir = mkdtempSync(join(tmpdir(), "cf-teams-"));
  db = openDatabase(join(dir, "site.db"));
  broker = new Broker({ db, backupDir: join(dir, "backups") });
  broker.principal(owner);
});

const person = (name: string, roles: string[], teams: string[] = []) =>
  broker.invites.accept(broker.invites.create(owner, { name, roles, teams })).principal;
const team = (name: string, roles: string[], members: string[] = [], by = owner) =>
  broker.teams.create(by, { name, roles, members }).id;
const now = (p: Principal) => broker.principal(p);
const pageRole = () =>
  broker.roles.create(owner, {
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
  }).id;

describe("teams", () => {
  it("asks for a passkey to make, change or delete one, and only a manager can", () => {
    const unconfirmed = { ...owner, confirmed: false };
    expect(() => team("Sales", ["editor"], [], unconfirmed)).toThrow(/confirm it's you/);
    const id = team("Sales", ["editor"]);
    expect(() => broker.teams.update(unconfirmed, id, { name: "Sellers" })).toThrow(
      /confirm it's you/,
    );
    expect(() => broker.teams.remove(unconfirmed, id)).toThrow(/confirm it's you/);
    const editor = now(person("Eve", ["editor"]));
    expect(() => broker.teams.find(editor)).toThrow(refused);
    expect(() => broker.teams.remove(editor, id)).toThrow(refused);
    const plugin: Principal = { id: "plugin:shop", kind: "plugin", name: "shop", roles: [] };
    expect(() => broker.teams.find(plugin)).toThrow(refused);
    broker.teams.remove(owner, id);
    expect(broker.teams.find(owner)).toEqual([]);
  });

  it("has a name in code that stays when what it's called changes, and is only used once", () => {
    const make = (named: string) => broker.teams.create(owner, { name: "Editors", named });
    const { id } = make("editors");
    expect(id).toBe("team:editors");
    expect(broker.teams.update(owner, id, { name: "Copy desk" })).toMatchObject({
      id,
      name: "Copy desk",
    });
    expect(() => make("editors")).toThrow(/already called/);
    expect(() => make("Not this")).toThrow(/lowercase/);
    broker.teams.remove(owner, id);
    expect(() => broker.teams.update(owner, id, { name: "Gone" })).toThrow(
      expect.objectContaining({ code: "CF-DOC001" }),
    );
  });
});

describe("roles", () => {
  it("asks for a passkey to make, change or delete one, and only a manager can", () => {
    const unconfirmed = { ...owner, confirmed: false };
    expect(() => broker.roles.create(unconfirmed, { name: "Helper" })).toThrow(/confirm it's you/);
    const { id } = broker.roles.create(owner, { name: "Helper" });
    expect(() => broker.roles.update(unconfirmed, id, { name: "Aide" })).toThrow(
      /confirm it's you/,
    );
    expect(() => broker.roles.remove(unconfirmed, id)).toThrow(/confirm it's you/);
    const editor = now(person("Eve", ["editor"]));
    expect(() => broker.roles.find(editor)).toThrow(refused);
    expect(() => broker.roles.update(editor, id, { name: "Mine" })).toThrow(refused);
    broker.roles.remove(owner, id);
    expect(broker.roles.get(owner, id)).toBeNull();
  });
});

describe("invites", () => {
  it("asks for a passkey to make one, only a manager can, and each works once", () => {
    const unconfirmed = { ...owner, confirmed: false };
    expect(() => broker.invites.create(unconfirmed, { name: "Ann", roles: ["editor"] })).toThrow(
      /confirm it's you/,
    );
    const editor = now(person("Eve", ["editor"]));
    expect(() => broker.invites.create(editor, { name: "Ann", roles: ["editor"] })).toThrow(
      refused,
    );
    const token = broker.invites.create(owner, { name: "Ann", roles: ["editor"] });
    expect(broker.invites.get(token)?.name).toBe("Ann");
    broker.invites.accept(token);
    expect(broker.invites.get(token)).toBeNull();
    expect(() => broker.invites.accept(token)).toThrow(
      expect.objectContaining({ code: "CF-AUTH002" }),
    );
  });
});

describe("several roles", () => {
  it("adds up what each role allows, and says which one allows it", () => {
    const role = pageRole();
    const sam = person("Sam", ["writer", role]);
    const page = broker.createDraft(owner, "pages", { title: "A", slug: "a" });
    const post = broker.createDraft(owner, "posts", { title: "B", slug: "b" });
    broker.publish(sam, page.id);
    expect(() => broker.publish(sam, post.id)).toThrow(refused);
    const publish = broker.access
      .check(owner, { id: sam.id }, page.id)
      .can.find((x) => x.verb === "publish");
    expect(publish).toMatchObject({ allowed: true, permissions: [{ role, applies: true }] });

    broker.staff.update(owner, sam.id, { roles: ["writer"] });
    expect(broker.may(now(sam), "publish", "pages")).toBe(false);
  });

  it("needs at least one role or team", () => {
    expect(() => broker.invites.create(owner, { name: "X" })).toThrow(/at least one/);
    const sam = person("Sam", ["writer"]);
    expect(() => broker.staff.update(owner, sam.id, { roles: [] })).toThrow(/at least one/);
  });

  it("keeps the owner the owner", () => {
    expect(() => broker.staff.update(owner, owner.id, { roles: ["reviewer"] })).toThrow(
      /needs one/,
    );
  });

  it("asks for a look at drafts by people who can't publish them, whatever their roles", () => {
    const sam = person("Sam", ["writer", pageRole()]);
    broker.createDraft(sam, "pages", { title: "A", slug: "a" });
    broker.createDraft(sam, "posts", { title: "B", slug: "b" });
    expect(broker.review.find(owner).docs.map((d) => d.doc.type)).toEqual(["posts"]);
  });
});

describe("teams", () => {
  it("gives members its roles until they leave, it changes or it's deleted", () => {
    const sam = person("Sam", ["reviewer"]);
    const kim = person("Kim", ["reviewer"]);
    const id = team("News", ["editor", pageRole()], [sam.id, kim.id]);
    expect(now(sam).roles).toContain("editor");
    expect(broker.staff.find(owner).find((p) => p.id === sam.id)).toMatchObject({
      roles: ["reviewer"],
      teams: [{ id, name: "News" }],
    });
    broker.teams.update(owner, id, { name: "News", roles: ["writer"], members: [kim.id] });
    expect([now(sam), now(kim)].map((p) => p.roles?.includes("writer"))).toEqual([false, true]);
    broker.teams.remove(owner, id);
    expect(now(kim).roles).toEqual(["reviewer"]);
  });

  it("lets someone be in several, and have only those", () => {
    const [a, b] = [team("A", ["writer"]), team("B", ["editor"])];
    const sam = person("Sam", [], [a, b]);
    expect(now(sam).roles?.toSorted()).toEqual(["editor", "writer"]);
    broker.teams.remove(owner, a);
    broker.teams.remove(owner, b);
    expect(now(sam).roles).toEqual([]);
    expect(broker.may(now(sam), "see", "posts")).toBe(false);
  });

  it("leaves managers to the owner, through a team too", () => {
    const admin = person("Ada", ["manager"]);
    const sam = person("Sam", ["writer"]);
    const admins = team("Admins", ["manager"]);
    const plain = team("Plain", ["editor"]);
    const only = /only the owner/;
    expect(() => team("More", ["manager"], [], admin)).toThrow(only);
    expect(() => broker.staff.update(admin, sam.id, { roles: [], teams: [admins] })).toThrow(only);
    expect(() => broker.invites.create(admin, { name: "X", teams: [admins] })).toThrow(only);
    const join = (id: string, name: string, roles: string[]) =>
      broker.teams.update(admin, id, { name, roles, members: [sam.id] });
    expect(() => join(admins, "Admins", ["manager"])).toThrow(only);
    expect(() => join(admins, "Admins", ["editor"])).toThrow(only);
    expect(() => join(plain, "Plain", ["manager"])).toThrow(only);
    expect(() => broker.teams.remove(admin, admins)).toThrow(only);
    // Someone who is an admin only through a team is as protected as any other.
    broker.staff.update(owner, sam.id, { roles: ["writer"], teams: [admins] });
    expect(() => broker.staff.remove(admin, sam.id)).toThrow(only);
    expect(() => broker.staff.update(admin, sam.id, { roles: ["reviewer"], teams: [] })).toThrow(
      only,
    );
    const editor = person("Eve", ["editor"]);
    expect(() => team("Mine", ["reviewer"], [editor.id], editor)).toThrow(refused);
  });

  it("doesn't let a manager's old invite into a team that has managers now", () => {
    const admin = person("Ada", ["manager"]);
    const id = team("News", ["editor"]);
    const token = broker.invites.create(admin, { name: "X", roles: ["reviewer"], teams: [id] });
    broker.teams.update(owner, id, { name: "News", roles: ["manager"], members: [] });
    expect(broker.invites.accept(token).principal.roles).toEqual(["reviewer"]);
  });

  it("holds on to a role a team uses, and lets go of people who are removed or erased", () => {
    const role = pageRole();
    const sam = person("Sam", ["reviewer"]);
    const id = team("News", [role], [sam.id]);
    expect(broker.roles.find(owner).find((r) => r.id === role)).toMatchObject({
      people: 1,
      teams: 1,
    });
    expect(() => broker.roles.remove(owner, role)).toThrow(/1 team has it/);
    broker.staff.remove(owner, sam.id);
    expect(broker.teams.find(owner).find((g) => g.id === id)?.members).toEqual([]);
    broker.staff.erase(owner, sam.id, { choice: "agreed" });
    // A seal is random letters, which can spell any short name.
    const rows = db.prepare("SELECT * FROM audit_log").all();
    const log = JSON.stringify(rows.map((row) => ({ ...(row as object), seal: "" })));
    expect(log).not.toContain("Sam");
  });

  it("isn't changed by restoring a backup", async () => {
    const sam = person("Sam", ["reviewer"]);
    const id = team("News", ["editor"], [sam.id]);
    const before = broker.backups.create(owner);
    broker.teams.remove(owner, id);
    await broker.backups.restore(owner, before.name);
    expect(now(sam).roles).toEqual(["reviewer"]);
    expect(broker.teams.find(owner)).toEqual([]);
  });
});
