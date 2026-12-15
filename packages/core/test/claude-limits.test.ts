import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  openDatabase,
  type Permission,
  type Principal,
  type Role,
  type RoleRule,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const claudeId = "agent:claude";
const limited = expect.objectContaining({ code: "CF-AUTH011" });

let broker: Broker;
let clock: Date;
beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), "cf-limits-")), "site.db"));
  broker = new Broker({ db, clock: () => clock });
  broker.principal(owner);
});

const person = (name: string, roles: Role[]) =>
  broker.acceptInvite(broker.createInvite(owner, { name, roles })).principal;
/** Claude, working for someone. */
const claudeFor = (who: { id: string }) =>
  broker.principal({ id: claudeId, kind: "agent", name: "Claude", for: { id: who.id } });
const limit = (roles: Role[] | null, off: Permission[] = [], grants: Permission[] = []) => {
  claudeFor(owner);
  broker.setGrants(owner, claudeId, grants, { roles, off });
};
const post = (p: Principal, slug: string, data = {}) =>
  broker.createDraft(p, "post", { title: slug, slug, ...data });
/** Change an item, starting from its latest version. */
const edit = (p: Principal, id: string, patch: Record<string, unknown>) =>
  broker.updateDraft(p, id, patch, {
    baseVersionId: broker.get(owner, id, { draft: true }).versionId,
  });
const role = (permissions: Permission[], rules: RoleRule[] = []) =>
  broker.saveRole(owner, { name: "For Claude", permissions, rules });

describe("Claude stays within what the person asking can do", () => {
  it("can't open a draft the person can't, and can open one they can", () => {
    const sam = person("Sam", ["contributor"]);
    const secret = post(owner, "secret");
    const mine = post(sam, "mine");
    const claude = claudeFor(sam);
    expect(() => broker.get(claude, secret.id, { draft: true })).toThrow(limited);
    expect(() => edit(claude, secret.id, { title: "x" })).toThrow(limited);
    expect(() => broker.history(claude, secret.id)).toThrow(limited);
    expect(broker.get(claude, mine.id, { draft: true }).id).toBe(mine.id);
    expect(broker.browse(claude, "post").docs.map((d) => d.id)).toEqual([mine.id]);
    expect(broker.query(claude, "post", { drafts: true }).map((d) => d.id)).toEqual([mine.id]);
    expect(broker.get(claudeFor(owner), secret.id, { draft: true }).id).toBe(secret.id);
  });

  it("needs both of them to be allowed, never just one", () => {
    const writer = person("Sam", ["contributor"]);
    const editor = person("Alex", ["editor"]);
    const item = post(writer, "a");
    // Alex may publish, but Claude hasn't been allowed to.
    expect(() => broker.publish(claudeFor(editor), item.id)).toThrow(/Claude/);
    limit(null, [], ["content:publish:post"]);
    // Now Claude may, but Sam may not.
    expect(() => broker.publish(claudeFor(writer), item.id)).toThrow(limited);
    broker.publish(claudeFor(editor), item.id);
    expect(broker.get(owner, item.id).status).toBe("published");
  });

  it("loses access as soon as the person does", () => {
    const sam = person("Sam", ["editor"]);
    const item = post(owner, "a");
    const maker = broker.previewMaker(claudeFor(sam));
    expect(broker.mayPreview(maker, item.id)).toBe(true);
    broker.setAccess(owner, sam.id, { roles: ["contributor"] });
    expect(() => broker.get(claudeFor(sam), item.id, { draft: true })).toThrow(limited);
    expect(broker.mayPreview(maker, item.id)).toBe(false);
    broker.setAccess(owner, sam.id, { roles: ["editor"] });
    broker.removePerson(owner, sam.id);
    expect(() => broker.get(claudeFor(sam), item.id, { draft: true })).toThrow(limited);
    expect(broker.mayPreview(maker, item.id)).toBe(false);
  });

  it("can do nothing for someone the site doesn't know, and doesn't add them", () => {
    const item = post(owner, "a");
    broker.publish(owner, item.id);
    const claude = claudeFor({ id: "user:nobody" });
    expect(() => broker.get(claude, item.id)).toThrow(limited);
    expect(broker.search(claude, "a")).toEqual([]);
    expect(broker.people(owner).map((p) => p.id)).not.toContain("user:nobody");
  });

  it("won't check an agent whose limits weren't looked up", () => {
    const item = post(owner, "a");
    const raw: Principal = { id: claudeId, kind: "agent", name: "Claude", for: { id: "user:x" } };
    expect(() => broker.get(raw, item.id, { draft: true })).toThrow(/broker\.principal/);
  });

  it("makes things for the person: theirs to keep working on, and marked as Claude's", () => {
    const sam = person("Sam", ["contributor"]);
    const made = post(claudeFor(sam), "made");
    expect(made.createdBy).toBe(sam.id);
    expect(broker.needsReview(owner).docs.map((i) => i.by)).toEqual(["Claude"]);
    expect(edit(sam, made.id, { title: "Better" }).data.title).toBe("Better");
    expect(broker.history(owner, made.id).at(-1)?.createdBy).toBe(claudeId);
  });

  it("records who it was working for, for changes and refusals", () => {
    const sam = person("Sam", ["contributor"]);
    const secret = post(owner, "secret");
    post(claudeFor(sam), "made");
    expect(() => broker.get(claudeFor(sam), secret.id, { draft: true })).toThrow();
    const entries = broker.activity(owner, { principalId: sam.id }).entries;
    for (const action of ["content.create", "request.denied"])
      expect(entries.find((e) => e.action === action)).toMatchObject({
        principalId: claudeId,
        forId: sam.id,
      });
  });

  it("keeps to the person's fields and items", () => {
    const some = role(
      [],
      [
        {
          type: "post",
          reach: "all",
          where: [],
          read: ["title", "slug"],
          edit: ["title"],
          publish: false,
          delete: false,
        },
      ],
    );
    const sam = person("Sam", [some]);
    const item = post(owner, "a", { excerpt: "Hidden words" });
    const claude = claudeFor(sam);
    expect(broker.get(claude, item.id, { draft: true }).data).not.toHaveProperty("excerpt");
    expect(() => edit(claude, item.id, { excerpt: "x" })).toThrow();
    expect(edit(claude, item.id, { title: "New" }).data.title).toBe("New");
  });
});

describe("Claude's own limits hold even when the owner asks", () => {
  it("keeps it inside the roles chosen for it", () => {
    const page = broker.createDraft(owner, "page", { title: "P", slug: "p" });
    const item = post(owner, "a");
    limit([role(["content:readDrafts:post", "content:write:post"])]);
    const claude = claudeFor(owner);
    edit(claude, item.id, { title: "Fine" });
    expect(() => broker.get(claude, page.id, { draft: true })).toThrow(limited);
    expect(() => edit(claude, page.id, { title: "x" })).toThrow(limited);
    // The owner isn't limited by it.
    expect(edit(owner, page.id, { title: "y" }).data.title).toBe("y");
    limit(null);
    expect(broker.get(claudeFor(owner), page.id, { draft: true }).id).toBe(page.id);
  });

  it("limits it to what it made, when its role says their own", () => {
    const theirs = post(owner, "owners");
    limit(["contributor"]);
    const claude = claudeFor(owner);
    const made = post(claude, "made");
    edit(claude, made.id, { title: "Again" });
    expect(() => edit(claude, theirs.id, { title: "x" })).toThrow(limited);
    expect(broker.browse(claude, "post").docs.map((d) => d.id)).toEqual([made.id]);
  });

  it("only narrows: a role that can publish or delete doesn't let Claude", () => {
    limit(["editor"]);
    const claude = claudeFor(owner);
    const made = post(claude, "made");
    expect(() => broker.publish(claude, made.id)).toThrow(/CF-AUTH001|permission|allowed/i);
    expect(() => broker.trash(claude, made.id)).toThrow();
  });

  it("switches off suggestions and opening the admin, one by one", () => {
    const files = { "x.ts": "" };
    expect(broker.mayOpenAdmin(claudeFor(owner))).toBe(true);
    broker.proposeTheme(claudeFor(owner), files, "one");
    limit(null, ["theme:propose"]);
    expect(() => broker.proposeTheme(claudeFor(owner), files, "two")).toThrow();
    // A role is about content, so it leaves suggestions alone.
    limit(["editor"]);
    broker.proposeTheme(claudeFor(owner), files, "three");
    // The owner must be able to sign in before this way in is closed.
    expect(() => limit(null, ["admin:open"])).toThrow(/passkey/);
    broker.addPasskey(broker.principal(owner), {
      id: "k",
      publicKey: "k",
      counter: 0,
      name: "Key",
    });
    limit(null, ["admin:open"]);
    expect(broker.mayOpenAdmin(claudeFor(owner))).toBe(false);
  });

  it("opens the admin as the owner only when it works for the owner", () => {
    expect(broker.mayOpenAdmin(claudeFor(person("Sam", ["admin"])))).toBe(false);
  });

  it("pauses at once, cancels what it scheduled, and carries on with the same limits", () => {
    limit(["editor"], [], ["content:publish:post"]);
    const item = post(claudeFor(owner), "a");
    broker.schedulePublish(claudeFor(owner), item.id, new Date("2026-01-02T00:00:00Z"));
    broker.pauseAgent({ ...owner, grants: [], confirmed: false }, claudeId, true);
    expect(broker.scheduleOf(owner, item.id)).toBeNull();
    const paused = claudeFor(owner);
    expect(() => broker.get(paused, item.id, { draft: true })).toThrow(/paused/);
    expect(() => broker.proposeTheme(paused, { "x.ts": "" }, "x")).toThrow(/paused|allowed/);
    expect(broker.mayOpenAdmin(paused)).toBe(false);
    expect(() => broker.pauseAgent({ ...owner, confirmed: false }, claudeId, false)).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    broker.pauseAgent(owner, claudeId, false);
    expect(claudeFor(owner)).toMatchObject({ paused: false, grants: ["content:publish:post"] });
  });

  it("refuses limits that make no sense, and can't change its own", () => {
    expect(() => limit([])).toThrow(/at least one role/);
    expect(() => limit(["admin"])).toThrow(/can be limited to/);
    expect(() => limit(null, ["content:read:post"])).toThrow(/switched off/);
    expect(() =>
      broker.setGrants(claudeFor(owner), claudeId, ["*"], { roles: null, off: [] }),
    ).toThrow();
    expect(() => broker.pauseAgent(claudeFor(owner), claudeId, false)).toThrow();
    const used = role(["content:readDrafts:post"]);
    limit([used]);
    expect(() => broker.deleteRole(owner, used)).toThrow(/limited to it/);
  });

  it("says in Check access that the limit is why", () => {
    const page = broker.createDraft(owner, "page", { title: "P", slug: "p" });
    limit([role(["content:readDrafts:post"])]);
    const write = broker
      .checkAccess(owner, { id: claudeId }, page.id)
      .can.find((x) => x.verb === "write");
    expect(write).toMatchObject({ allowed: false, limit: "reach" });
  });
});
