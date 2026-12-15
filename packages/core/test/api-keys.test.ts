import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  endedKeyDays,
  openDatabase,
  type Permission,
  type Principal,
  type Role,
  type RoleRule,
  redactText,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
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
const person = (name: string, roles: Role[]) =>
  broker.acceptInvite(broker.createInvite(owner, { name, roles })).principal;
const make = (by: Principal, roles: Role[], publish = false, name = "Zapier") =>
  broker.createApiKey(by, { name, roles, publish, days: 30 });
const as = (token: string): Principal => {
  const p = broker.keyPrincipal(token);
  if (!p) throw new Error("the key doesn't work");
  return p;
};
const post = (p: Principal, slug: string) => broker.createDraft(p, "post", { title: slug, slug });
const role = (permissions: Permission[], rules: RoleRule[] = []) =>
  broker.saveRole(owner, { name: "For a tool", permissions, rules });

describe("a key for an outside tool", () => {
  it("drafts within its roles, and what it makes belongs to whoever made the key", () => {
    const key = as(make(owner, ["editor"]));
    const draft = post(key, "hello");
    expect(draft.createdBy).toBe(owner.id);
    expect(() => broker.publish(key, draft.id)).toThrow(refused);
    expect(broker.needsReview(owner).docs[0]?.by).toBe("Zapier");
    expect(broker.activity(owner).entries[0]).toMatchObject({
      principalId: key.id,
      forId: owner.id,
    });
  });

  it("publishes only when that was chosen, and never deletes, whatever its roles", () => {
    const key = as(make(owner, ["editor"], true));
    const draft = post(key, "hello");
    expect(broker.publish(key, draft.id).status).toBe("published");
    expect(() => broker.trash(key, draft.id)).toThrow();
    // Allowed to publish, but its role can't.
    const weak = as(make(owner, ["contributor"], true));
    expect(() => broker.publish(weak, post(weak, "two").id)).toThrow(refused);
  });

  it("keeps to the items and fields a role of your own opens", () => {
    const doc = post(owner, "mine");
    const only = role(
      [],
      [
        {
          type: "post",
          reach: "all",
          where: [],
          read: [],
          edit: ["excerpt"],
          publish: false,
          delete: false,
        },
      ],
    );
    const key = as(make(owner, [only]));
    const change = (patch: Record<string, unknown>) =>
      broker.updateDraft(key, doc.id, patch, {
        baseVersionId: broker.get(owner, doc.id, { draft: true }).versionId,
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
    expect(() => broker.people(key)).toThrow(refused);
    expect(() => broker.apiKeys(key)).toThrow(refused);
    expect(() => make(key, ["viewer"])).toThrow(refused);
    expect(() => broker.proposeTheme(key, {}, "")).toThrow(refused);
    expect(broker.mayOpenAdmin(key)).toBe(false);
    expect(broker.sessionPrincipal(make(owner, ["viewer"]))).toBeNull();
  });

  it("does less at once when its maker can, and stops when they lose their access", () => {
    const ada = person("Ada", ["admin"]);
    const token = make(ada, ["editor"]);
    const doc = post(owner, "owners");
    const edit = () =>
      broker.updateDraft(
        as(token),
        doc.id,
        { excerpt: String(Math.random()) },
        {
          baseVersionId: broker.get(owner, doc.id, { draft: true }).versionId,
        },
      );
    edit();
    broker.setAccess(owner, ada.id, { roles: ["contributor"] });
    expect(edit).toThrow(/the person who made it can't do that either/);

    broker.pausePerson(owner, ada.id, true);
    expect(broker.keyPrincipal(token)).toBeNull();
    expect(broker.apiKeys(owner)[0]?.stopped).toBe("maker");
    broker.pausePerson(owner, ada.id, false);
    expect(broker.keyPrincipal(token)).not.toBeNull();
    broker.removePerson(owner, ada.id);
    expect(broker.keyPrincipal(token)).toBeNull();
    expect(broker.apiKeys(owner)).toEqual([]);
  });

  it("always carries its maker's limits, even looked up by its id alone", () => {
    const key = as(make(owner, ["viewer"]));
    const bare = broker.principal({ id: key.id, kind: "agent", name: "", for: { id: "user:x" } });
    expect(bare.for?.id).toBe(owner.id);
    expect(bare.limits).toHaveLength(2);
  });

  it("ends on its day, and is cleared away a while after", () => {
    const token = make(owner, ["editor"]);
    const held = as(token);
    days(30);
    expect(broker.keyPrincipal(token)).toBeNull();
    // Nothing that looked it up earlier by id gets more.
    const later = broker.principal({ id: held.id, kind: "agent", name: "" });
    expect(() => post(later, "late")).toThrow(/it has ended/);
    expect(broker.apiKeys(owner)[0]?.stopped).toBe("ended");
    broker.pruneSignIns();
    expect(broker.apiKeys(owner)).toHaveLength(1);
    days(endedKeyDays);
    broker.pruneSignIns();
    expect(broker.apiKeys(owner)).toEqual([]);
  });

  it("stops at once when it's ended, and a restored backup doesn't bring it back", async () => {
    const token = make(owner, ["editor"]);
    const { id } = as(token);
    const backup = broker.backup(owner);
    broker.endApiKey(owner, id);
    expect(broker.keyPrincipal(token)).toBeNull();
    await broker.restore(owner, backup.name);
    expect(broker.keyPrincipal(token)).toBeNull();
    expect(broker.authorName(owner, id)).toBe("Zapier");
  });

  it("asks for a passkey to make one, but not to end one", () => {
    const { id } = as(make(owner, ["viewer"]));
    const stale = { ...owner, confirmed: false };
    expect(() => make(stale, ["viewer"])).toThrow(expect.objectContaining({ code: "CF-AUTH008" }));
    broker.endApiKey(stale, id);
    expect(broker.apiKeys(owner)).toEqual([]);
  });

  it("needs a name, a role that isn't the owner's or an admin's, and an end", () => {
    const bad = (input: object) =>
      broker.createApiKey(owner, { name: "X", roles: ["viewer"], days: 30, ...input });
    expect(() => bad({ name: " " })).toThrow(cantMake);
    expect(() => bad({ days: 366 })).toThrow(cantMake);
    expect(() => bad({ days: Number.NaN })).toThrow(cantMake);
    for (const roles of [[], ["admin"], ["owner"], ["custom:nope"]])
      expect(() => bad({ roles })).toThrow();
    expect(broker.apiKeys(owner)).toEqual([]);
    expect(broker.accessSubjects(owner).filter((s) => s.kind === "agent")).toEqual([]);
  });

  it("is kept only as a hash, and is hidden from logs", () => {
    const token = make(owner, ["viewer"]);
    expect(token).toMatch(/^cfk_[\w-]{43}$/);
    for (const file of ["site.db", "site.db-wal"])
      expect(readFileSync(join(dir, file)).includes(token)).toBe(false);
    expect(redactText(`failed with ${token}`)).toBe("failed with [hidden]");
  });

  it("keeps a role it uses from being deleted", () => {
    const only = role(["content:write:post"]);
    make(owner, [only]);
    expect(() => broker.deleteRole(owner, only)).toThrow(/the key “Zapier” uses it/);
  });

  it("shows beforehand what it could do", () => {
    const of = (publish: boolean) =>
      broker
        .apiKeySummary(owner, { roles: ["editor"], publish })
        .types.find((t) => t.type === "post");
    expect(of(false)).toMatchObject({ write: "all", publish: "none", delete: "none" });
    expect(of(true)).toMatchObject({ publish: "all", delete: "none" });
    // Publishing that asks for a passkey is for people only.
    broker.setSensitiveActions(owner, ["content:publish:post"]);
    expect(of(true)).toMatchObject({ publish: "none" });
  });
});
