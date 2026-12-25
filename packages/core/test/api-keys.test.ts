import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  endedKeyDays,
  isData,
  openDatabase,
  type Permission,
  type Principal,
  redactText,
  siteTheme,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const refused = expect.objectContaining({ code: "CF-API002" });
const cantMake = expect.objectContaining({ code: "CF-API001" });

let broker: Broker;
let clock: Date;
let dir: string;
beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "cf-keys-"));
  const db = openDatabase(join(dir, "site.db"));
  broker = new Broker({
    db,
    clock: () => clock,
    mediaDir: join(dir, "media"),
    backupDir: join(dir, "backups"),
  });
  broker.principal(owner);
});

const days = (n: number) => {
  clock = new Date(clock.getTime() + n * 86_400_000);
};
const person = (name: string, roles: string[]) =>
  broker.invites.accept(broker.invites.create(owner, { name, roles })).principal;
const make = (by: Principal, roles: string[], publish = false, name = "Zapier") =>
  broker.keys.create(by, { name, roles, publish, days: 30 });
const as = (token: string): Principal => {
  const p = broker.keys.who(token);
  if (!p) throw new Error("the key doesn't work");
  return p;
};
const post = (p: Principal, slug: string) => broker.createDraft(p, "posts", { title: slug, slug });
const role = (...permissions: Permission[]) =>
  broker.roles.create(owner, { name: "For a tool", permissions }).id;

describe("a key for an outside tool", () => {
  it("drafts within its roles, and what it makes belongs to whoever made the key", () => {
    const key = as(make(owner, ["editor"]));
    const draft = post(key, "hello");
    expect(draft.createdBy).toBe(owner.id);
    expect(() => broker.publish(key, draft.id)).toThrow(refused);
    expect(broker.review.find(owner).docs[0]?.by).toBe("Zapier");
    expect(broker.activity.find(owner).entries[0]).toMatchObject({
      principalId: key.id,
      forId: owner.id,
    });
  });

  it("publishes only when that was chosen, and trashes when its role does", () => {
    const key = as(make(owner, ["editor"], true));
    const draft = post(key, "hello");
    expect(broker.publish(key, draft.id).status).toBe("published");
    broker.trash.put(key, draft.id);
    // Allowed to publish, but its role can't.
    const weak = as(make(owner, ["writer"], true));
    expect(() => broker.publish(weak, post(weak, "two").id)).toThrow(refused);
  });

  it("keeps to the items and fields a role of your own opens", () => {
    const doc = post(owner, "mine");
    const only = role({
      can: ["create", "write"],
      tables: ["posts"],
      fields: ["excerpt"],
      whose: "any",
      if: true,
    });
    const key = as(make(owner, [only]));
    const change = (patch: Record<string, unknown>) =>
      broker.updateDraft(key, doc.id, patch, {
        baseVersionId: broker.get(owner, doc.id, { drafts: true }).versionId,
      });
    expect(Object.keys(change({ excerpt: "Short" }).data).sort()).toEqual([
      "excerpt",
      "slug",
      "title",
    ]);
    expect(() => change({ title: "Changed" })).toThrow(
      expect.objectContaining({ code: "CF-AUTH007" }),
    );
  });

  it("can't manage the site or make more keys", () => {
    const key = as(make(owner, ["editor"], true));
    expect(() => broker.staff.find(key)).toThrow(refused);
    expect(() => broker.keys.find(key)).toThrow(refused);
    expect(() => make(key, ["reviewer"])).toThrow(refused);
    expect(() =>
      broker.extensions.create(key, "theme", { name: siteTheme, files: {}, note: "" }),
    ).toThrow(refused);
    expect(broker.agents.mayOpenAdmin(key)).toBe(false);
    expect(broker.sessions.who(make(owner, ["reviewer"]))).toBeNull();
  });

  it("does less at once when its maker can, and stops when they lose their access", () => {
    const ada = person("Ada", ["manager"]);
    const token = make(ada, ["editor"]);
    const doc = post(owner, "owners");
    const edit = () =>
      broker.updateDraft(
        as(token),
        doc.id,
        { excerpt: String(Math.random()) },
        {
          baseVersionId: broker.get(owner, doc.id, { drafts: true }).versionId,
        },
      );
    edit();
    broker.staff.update(owner, ada.id, { roles: ["writer"] });
    expect(edit).toThrow(/the person who made it can't do that either/);

    broker.staff.pause(owner, ada.id);
    expect(broker.keys.who(token)).toBeNull();
    expect(broker.keys.find(owner)[0]?.stopped).toBe("maker");
    broker.staff.resume(owner, ada.id);
    expect(broker.keys.who(token)).not.toBeNull();
    broker.staff.remove(owner, ada.id);
    expect(broker.keys.who(token)).toBeNull();
    expect(broker.keys.find(owner)).toEqual([]);
  });

  it("always carries its maker's limits, even looked up by its id alone", () => {
    const key = as(make(owner, ["reviewer"]));
    const bare = broker.principal({ id: key.id, kind: "agent", name: "", for: { id: "user:x" } });
    expect(bare.for?.id).toBe(owner.id);
    expect(bare.within?.map((w) => w.id)).toEqual([owner.id]);
  });

  it("ends on its day, and is cleared away a while after", () => {
    const token = make(owner, ["editor"]);
    const held = as(token);
    days(30);
    expect(broker.keys.who(token)).toBeNull();
    // Nothing that looked it up earlier by id gets more.
    const later = broker.principal({ id: held.id, kind: "agent", name: "" });
    expect(() => post(later, "late")).toThrow(/it has ended/);
    expect(broker.keys.find(owner)[0]?.stopped).toBe("ended");
    broker.pruneSignIns();
    expect(broker.keys.find(owner)).toHaveLength(1);
    days(endedKeyDays);
    broker.pruneSignIns();
    expect(broker.keys.find(owner)).toEqual([]);
  });

  it("stops at once when it's ended, and a restored backup doesn't bring it back", async () => {
    const token = make(owner, ["editor"]);
    const { id } = as(token);
    const backup = broker.backups.create(owner);
    broker.keys.end(owner, id);
    expect(broker.keys.who(token)).toBeNull();
    await broker.backups.restore(owner, backup.name);
    expect(broker.keys.who(token)).toBeNull();
    expect(broker.authorName(owner, id)).toBe("Zapier");
  });

  it("asks for a passkey to make one, but not to end one", () => {
    const { id } = as(make(owner, ["reviewer"]));
    const stale = { ...owner, confirmed: false };
    expect(() => make(stale, ["reviewer"])).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    broker.keys.end(stale, id);
    expect(broker.keys.find(owner)).toEqual([]);
  });

  it("needs a name, a role that isn't the owner's or an admin's, and an end", () => {
    const bad = (input: object) =>
      broker.keys.create(owner, { name: "X", roles: ["reviewer"], days: 30, ...input });
    expect(() => bad({ name: " " })).toThrow(cantMake);
    expect(() => bad({ days: 366 })).toThrow(cantMake);
    expect(() => bad({ days: Number.NaN })).toThrow(cantMake);
    for (const roles of [[], ["admin"], ["owner"], ["role:nope"]])
      expect(() => bad({ roles })).toThrow();
    expect(broker.keys.find(owner)).toEqual([]);
    expect(broker.access.subjects(owner).filter((s) => s.kind === "agent")).toEqual([]);
  });

  it("is kept only as a hash, and is hidden from logs", () => {
    const token = make(owner, ["reviewer"]);
    expect(token).toMatch(/^cfk_[\w-]{43}$/);
    for (const file of ["site.db", "site.db-wal"])
      expect(readFileSync(join(dir, file)).includes(token)).toBe(false);
    expect(redactText(`failed with ${token}`)).toBe("failed with [hidden]");
  });

  it("keeps a role it uses from being deleted", () => {
    const only = role({
      can: ["create", "write"],
      tables: ["posts"],
      fields: ["all"],
      whose: "any",
      if: true,
    });
    make(owner, [only]);
    expect(() => broker.roles.remove(owner, only)).toThrow(/the key “Zapier” uses it/);
  });

  it("shows beforehand what it could do", () => {
    const summary = (publish: boolean) =>
      broker.keys
        .preview(owner, { roles: ["editor"], publish })
        .permissions.map((s) => s.permission)
        .filter(isData)
        .filter((p) => p.tables.includes("posts"))
        .map((p) => [p.can, p.fields]);
    const draft = [[["see", "create", "write"], ["all"]]];
    expect(summary(false)).toEqual(draft);
    expect(summary(true)).toEqual([
      [
        ["see", "create", "write"],
        ["all", "published"],
      ],
    ]);
    // Publishing that asks for a passkey is for people only.
    broker.sensitiveActions.set(owner, ["publish posts"]);
    expect(summary(true)).toEqual(draft);
  });
});
