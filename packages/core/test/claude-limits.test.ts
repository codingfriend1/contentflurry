import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Permission, type Principal, siteTheme } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const claudeId = "agent:claude";
const limited = expect.objectContaining({ code: "CF-AUTH011" });

let broker: Broker;
let clock: Date;
let n = 0;
beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), "cf-limits-")), "site.db"));
  broker = new Broker({ db, clock: () => clock });
  broker.principal(owner);
});

const person = (name: string, roles: string[]) =>
  broker.invites.accept(broker.invites.create(owner, { name, roles })).principal;
/** Claude, working for someone. */
const claudeFor = (who: { id: string }) =>
  broker.principal({ id: claudeId, kind: "agent", name: "Claude", for: { id: who.id } });
const limit = (...roles: string[]) => {
  claudeFor(owner);
  broker.agents.update(owner, claudeId, { roles: roles });
};
const post = (p: Principal, slug: string, data = {}) =>
  broker.createDraft(p, "posts", { title: slug, slug, ...data });
/** Change an item, starting from its latest version. */
const edit = (p: Principal, id: string, patch: Record<string, unknown>) =>
  broker.updateDraft(p, id, patch, {
    baseVersionId: broker.get(owner, id, { drafts: true }).versionId,
  });
const role = (...permissions: Permission[]) =>
  broker.roles.create(owner, { name: `For Claude ${++n}`, permissions }).id;

describe("Claude stays within what the person asking can do", () => {
  it("can't open a draft the person can't, and can open one they can", () => {
    const sam = person("Sam", ["writer"]);
    const secret = post(owner, "secret");
    const mine = post(sam, "mine");
    const claude = claudeFor(sam);
    expect(() => broker.get(claude, secret.id, { drafts: true })).toThrow(limited);
    expect(() => edit(claude, secret.id, { title: "x" })).toThrow(limited);
    expect(() => broker.history(claude, secret.id)).toThrow(limited);
    expect(broker.get(claude, mine.id, { drafts: true }).id).toBe(mine.id);
    expect(broker.find(claude, "posts", { drafts: true }).map((d) => d.id)).toEqual([mine.id]);
    expect(broker.find(claude, "posts", { drafts: true }).map((d) => d.id)).toEqual([mine.id]);
    expect(broker.get(claudeFor(owner), secret.id, { drafts: true }).id).toBe(secret.id);
  });

  it("needs both of them to be allowed, never just one", () => {
    const writer = person("Sam", ["writer"]);
    const editor = person("Alex", ["editor"]);
    const item = post(writer, "a");
    // Alex may publish, but Claude's role doesn't.
    expect(() => broker.publish(claudeFor(editor), item.id)).toThrow(/Claude/);
    limit("editor");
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
    broker.staff.update(owner, sam.id, { roles: ["writer"] });
    expect(() => broker.get(claudeFor(sam), item.id, { drafts: true })).toThrow(limited);
    expect(broker.mayPreview(maker, item.id)).toBe(false);
    broker.staff.update(owner, sam.id, { roles: ["editor"] });
    broker.staff.remove(owner, sam.id);
    expect(() => broker.get(claudeFor(sam), item.id, { drafts: true })).toThrow(limited);
    expect(broker.mayPreview(maker, item.id)).toBe(false);
  });

  it("sees only what any visitor can for someone the site doesn't know, and doesn't add them", () => {
    const item = post(owner, "a");
    broker.publish(owner, item.id);
    const claude = claudeFor({ id: "user:nobody" });
    expect(broker.get(claude, item.id).id).toBe(item.id);
    expect(() => broker.get(claude, item.id, { drafts: true })).toThrow(limited);
    expect(() => post(claude, "b")).toThrow();
    expect(broker.staff.find(owner).map((p) => p.id)).not.toContain("user:nobody");
  });

  it("won't check an agent whose limits weren't looked up", () => {
    const item = post(owner, "a");
    const raw: Principal = { id: claudeId, kind: "agent", name: "Claude", for: { id: "user:x" } };
    expect(() => broker.get(raw, item.id, { drafts: true })).toThrow(/broker\.principal/);
  });

  it("makes things for the person: theirs to keep working on, and marked as Claude's", () => {
    const sam = person("Sam", ["writer"]);
    const made = post(claudeFor(sam), "made");
    expect(made.createdBy).toBe(sam.id);
    expect(broker.needsReview(owner).docs.map((i) => i.by)).toEqual(["Claude"]);
    expect(edit(sam, made.id, { title: "Better" }).data.title).toBe("Better");
    expect(broker.history(owner, made.id).at(-1)?.createdBy).toBe(claudeId);
  });

  it("records who it was working for, for changes and refusals", () => {
    const sam = person("Sam", ["writer"]);
    const secret = post(owner, "secret");
    post(claudeFor(sam), "made");
    expect(() => broker.get(claudeFor(sam), secret.id, { drafts: true })).toThrow();
    const entries = broker.activity.find(owner, { principalId: sam.id }).entries;
    for (const action of ["content.create", "request.denied"])
      expect(entries.find((e) => e.action === action)).toMatchObject({
        principalId: claudeId,
        forId: sam.id,
      });
  });

  it("keeps to the person's fields and items", () => {
    const some = role(
      { can: ["see"], tables: ["posts"], fields: ["title"], whose: "any", if: true },
      { can: ["create", "write"], tables: ["posts"], fields: ["title"], whose: "any", if: true },
    );
    const sam = person("Sam", [some]);
    const item = post(owner, "a", { excerpt: "Hidden words" });
    const claude = claudeFor(sam);
    expect(broker.get(claude, item.id, { drafts: true }).data).not.toHaveProperty("excerpt");
    expect(() => edit(claude, item.id, { excerpt: "x" })).toThrow();
    expect(edit(claude, item.id, { title: "New" }).data.title).toBe("New");
  });
});

describe("Claude's own limits hold even when the owner asks", () => {
  it("keeps it inside the roles chosen for it", () => {
    const page = broker.createDraft(owner, "pages", { title: "P", slug: "p" });
    const item = post(owner, "a");
    limit(
      role({
        can: ["create", "write"],
        tables: ["posts"],
        fields: ["all"],
        whose: "any",
        if: true,
      }),
    );
    const claude = claudeFor(owner);
    edit(claude, item.id, { title: "Fine" });
    expect(() => broker.get(claude, page.id, { drafts: true })).toThrow(limited);
    expect(() => edit(claude, page.id, { title: "x" })).toThrow(limited);
    // The owner isn't limited by it.
    expect(edit(owner, page.id, { title: "y" }).data.title).toBe("y");
    limit("claude");
    expect(broker.get(claudeFor(owner), page.id, { drafts: true }).id).toBe(page.id);
  });

  it("limits it to what it made, when its role says their own", () => {
    const theirs = post(owner, "owners");
    limit("writer");
    const claude = claudeFor(owner);
    const made = post(claude, "made");
    edit(claude, made.id, { title: "Again" });
    expect(() => edit(claude, theirs.id, { title: "x" })).toThrow(limited);
    expect(broker.find(claude, "posts", { drafts: true }).map((d) => d.id)).toEqual([made.id]);
  });

  it("publishes when its role says so, and never deletes or runs the site", async () => {
    limit(
      role(
        {
          can: ["create", "write", "delete"],
          tables: ["posts"],
          fields: ["all", "published"],
          whose: "any",
          if: true,
        },
        {
          can: ["see", "create", "delete"],
          tables: ["themes"],
          fields: ["all"],
          whose: "any",
          if: true,
        },
        { can: ["write"], tables: ["themes"], fields: ["published"], whose: "any", if: true },
      ),
    );
    const claude = claudeFor(owner);
    const made = post(claude, "made");
    expect(broker.publish(claude, made.id).status).toBe("published");
    expect(() => broker.trash(claude, made.id)).toThrow(limited);
    await expect(broker.extensions.use(claude, "theme", siteTheme, null)).rejects.toThrow(limited);
    expect(() => broker.staff.find(claude)).toThrow(limited);
  });

  it("suggests themes only while a role says so, and opens the admin while the owner lets it", () => {
    const files = { "x.ts": "" };
    expect(broker.agents.mayOpenAdmin(claudeFor(owner))).toBe(true);
    broker.extensions.create(claudeFor(owner), "theme", {
      name: siteTheme,
      files: files,
      note: "one",
    });
    limit("editor");
    expect(() =>
      broker.extensions.create(claudeFor(owner), "theme", {
        name: siteTheme,
        files: files,
        note: "two",
      }),
    ).toThrow(limited);
    // That isn't up to its roles.
    expect(broker.agents.mayOpenAdmin(claudeFor(owner))).toBe(true);
    broker.agents.update(owner, claudeFor(owner).id, { opensAdmin: false });
    expect(broker.agents.mayOpenAdmin(claudeFor(owner))).toBe(false);
    expect(() =>
      broker.agents.update(claudeFor(owner), claudeFor(owner).id, { opensAdmin: true }),
    ).toThrow();
    broker.agents.update(owner, claudeFor(owner).id, { opensAdmin: true });
    expect(broker.agents.mayOpenAdmin(claudeFor(owner))).toBe(true);
  });

  it("opens the admin as the owner only when it works for the owner", () => {
    expect(broker.agents.mayOpenAdmin(claudeFor(person("Sam", ["manager"])))).toBe(false);
  });

  it("pauses at once, cancels what it scheduled, and carries on with the same roles", () => {
    limit("editor");
    const item = post(claudeFor(owner), "a");
    broker.schedule.publishAt(claudeFor(owner), item.id, new Date("2026-01-02T00:00:00Z"));
    broker.agents.pause({ ...owner, confirmed: false }, claudeId);
    expect(broker.schedule.of(owner, item.id)).toBeNull();
    const paused = claudeFor(owner);
    expect(() => broker.get(paused, item.id, { drafts: true })).toThrow(/paused/);
    expect(() => broker.createDraft(paused, "posts", { title: "New" })).toThrow(/paused/);
    expect(() =>
      broker.extensions.create(paused, "theme", {
        name: siteTheme,
        files: { "x.ts": "" },
        note: "x",
      }),
    ).toThrow(/paused/);
    expect(broker.agents.mayOpenAdmin(paused)).toBe(false);
    expect(() => broker.agents.resume({ ...owner, confirmed: false }, claudeId)).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    broker.agents.resume(owner, claudeId);
    expect(claudeFor(owner).paused).toBeFalsy();
    expect(claudeFor(owner).roles).toEqual(["editor"]);
  });

  it("refuses roles that make no sense, and can't change its own", () => {
    expect(() => limit()).toThrow(/at least one role/);
    for (const id of ["owner", "manager", "nothing"])
      expect(() => limit(id)).toThrow(/isn't a role it can be given/);
    expect(() => broker.agents.update(claudeFor(owner), claudeId, { roles: ["editor"] })).toThrow(
      limited,
    );
    expect(() => broker.agents.resume(claudeFor(owner), claudeId)).toThrow(limited);
    const used = role({ can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: true });
    limit(used);
    expect(() => broker.roles.remove(owner, used)).toThrow(/Claude/);
  });

  it("says in Check access whether it's Claude's role or the person", () => {
    const page = broker.createDraft(owner, "pages", { title: "P", slug: "p" });
    limit(role({ can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: true }));
    const write = broker.access
      .check(owner, { id: claudeId }, page.id)
      .can.find((x) => x.verb === "write");
    expect(write).toMatchObject({ allowed: false, stoppedBy: "role" });
  });
});
