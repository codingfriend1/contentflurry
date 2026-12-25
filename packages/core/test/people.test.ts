import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, ContentFlurryError, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

let time = new Date("2026-12-14T12:00:00Z");
let broker: Broker;
let dir: string;
beforeEach(() => {
  time = new Date("2026-12-14T12:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "cf-people-"));
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    backupDir: join(dir, "backups"),
    mediaDir: join(dir, "media"),
    clock: () => time,
  });
  broker.principal(owner);
});

function join_(role: "manager" | "editor", name = "Sam") {
  const token = broker.invites.create(owner, { name, roles: [role] });
  return broker.invites.accept(token, { name, device: "Safari on Mac" });
}

describe("people", () => {
  it("invites someone with a one-time link that only works once and expires", () => {
    const token = broker.invites.create(owner, { name: "Sam", roles: ["editor"] });
    expect(broker.invites.get(token)).toEqual({
      name: "Sam",
      roles: [
        { id: "editor", name: "Editor", description: "Looks after everything that's published" },
      ],
      teams: [],
      existing: false,
      endsAt: null,
    });
    const { principal, session } = broker.invites.accept(token, { name: "Sam Lee" });
    expect(principal).toMatchObject({ kind: "user", name: "Sam Lee", roles: ["editor"] });
    expect(broker.sessions.who(session)?.id).toBe(principal.id);
    expect(() => broker.invites.accept(token)).toThrow(ContentFlurryError);

    const late = broker.invites.create(owner, { name: "Kim", roles: ["reviewer"] });
    time = new Date(time.getTime() + 8 * 86_400_000);
    expect(broker.invites.get(late)).toBeNull();
    expect(() => broker.invites.accept(late)).toThrow(ContentFlurryError);
  });

  it("stores only hashes of links and sessions", () => {
    const token = broker.invites.create(owner, { name: "Sam", roles: ["editor"] });
    const { session } = broker.invites.accept(token);
    const db = openDatabase(join(dir, "site.db"));
    const dump = JSON.stringify([
      db.prepare("SELECT * FROM invites").all(),
      db.prepare("SELECT * FROM sessions").all(),
    ]);
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(session);
  });

  it("lets an editor publish but not manage people, plugins or Claude", () => {
    const { principal: editor } = join_("editor");
    const post = broker.createDraft(editor, "posts", { title: "Hello", slug: "hello" });
    broker.publish(editor, post.id);
    expect(broker.get(owner, post.id).status).toBe("published");
    expect(() => broker.staff.find(editor)).toThrow(/not allowed/);
    expect(() => broker.invites.create(editor, { name: "X", roles: ["reviewer"] })).toThrow(
      /not allowed/,
    );
    expect(() => broker.agents.update(editor, "agent:claude", { roles: ["editor"] })).toThrow(
      /not allowed/,
    );
    expect(() => broker.plugins.approve(editor, "newsletter", [])).toThrow(/not allowed/);
    expect(() => broker.staff.update(editor, editor.id, { roles: ["manager"] })).toThrow(
      /not allowed/,
    );
  });

  it("keeps the owner and admins safe from people who aren't the owner", () => {
    const { principal: admin } = join_("manager", "Ada");
    const { principal: editor } = join_("editor", "Eve");
    expect(() => broker.invites.create(admin, { name: "X", roles: ["manager"] })).toThrow(
      /only the owner/,
    );
    expect(() => broker.staff.update(admin, owner.id, { roles: ["reviewer"] })).toThrow(
      /only the owner/,
    );
    expect(() => broker.staff.remove(admin, owner.id)).toThrow(/only the owner/);
    expect(() => broker.staff.update(owner, editor.id, { roles: ["owner"] })).toThrow(
      /isn't a role/,
    );
    broker.staff.update(admin, editor.id, { roles: ["writer"] });
    expect(broker.principal(editor).roles).toEqual(["writer"]);
    const second = join_("manager", "Bo").principal;
    expect(() => broker.sessions.endAll(admin, second.id)).toThrow(/only the owner/);
    broker.sessions.endAll(owner, second.id);
  });

  it("removing someone signs them out, voids their links and takes their permissions", () => {
    const { principal: editor, session } = join_("editor");
    const link = broker.invites.create(owner, { name: editor.name, principalId: editor.id });
    broker.staff.remove(owner, editor.id);
    expect(broker.sessions.who(session)).toBeNull();
    expect(broker.invites.get(link)).toBeNull();
    expect(broker.principal(editor).roles).toEqual([]);
    expect(broker.staff.find(owner).map((p) => p.name)).toEqual(["Owner"]);
    expect(() => broker.staff.remove(owner, owner.id)).toThrow();
  });

  it("signs someone out everywhere, and lets them sign in again with a new link", () => {
    const { principal: editor, session } = join_("editor");
    const other = broker.sessions.start(editor.id, "Chrome on Windows");
    expect(broker.staff.find(owner).find((p) => p.id === editor.id)?.sessions).toHaveLength(2);
    broker.sessions.endAll(editor, editor.id);
    expect(broker.sessions.who(session)).toBeNull();
    expect(broker.sessions.who(other)).toBeNull();
    const again = broker.invites.accept(
      broker.invites.create(owner, { name: "", principalId: editor.id }),
    );
    expect(again.principal.id).toBe(editor.id);
  });

  it("ends a manager's sign-in link for someone who became a manager since", () => {
    const { principal: admin } = join_("manager");
    const { principal: editor } = join_("editor", "Kim");
    const byManager = broker.invites.create(admin, { name: "", principalId: editor.id });
    const byOwner = broker.invites.create(owner, { name: "", principalId: editor.id });
    expect(broker.invites.get(byManager)?.existing).toBe(true);
    broker.staff.update(owner, editor.id, { roles: ["manager"] });
    expect(broker.invites.get(byManager)).toBeNull();
    expect(() => broker.invites.accept(byManager)).toThrow(ContentFlurryError);
    expect(broker.invites.accept(byOwner).principal.id).toBe(editor.id);
  });

  it("sessions expire after 30 days", () => {
    const { session } = join_("editor");
    time = new Date(time.getTime() + 31 * 86_400_000);
    expect(broker.sessions.who(session)).toBeNull();
  });

  it("a restore keeps today's people and sessions", async () => {
    const { principal: editor, session } = join_("editor");
    const backup = broker.backups.create(owner);
    broker.staff.remove(owner, editor.id);
    await broker.backups.restore(owner, backup.name);
    expect(broker.sessions.who(session)).toBeNull();
    expect(broker.principal(editor).roles).toEqual([]);
  });

  it("a session is fresh for ten minutes after sign-in or confirming", () => {
    const { principal, session: first } = join_("editor");
    broker.passkeys.create(principal, { id: "k", publicKey: "pk", counter: 0, name: "k" });
    const other = join_("manager", "Ada");
    let session = first;
    expect(broker.sessions.isFresh(session)).toBe(true);
    time = new Date(time.getTime() + 11 * 60_000);
    expect(broker.sessions.isFresh(session)).toBe(false);
    // Someone else's passkey can't confirm it, and confirming replaces the token.
    broker.passkeys.create(other.principal, {
      id: "ada",
      publicKey: "pk",
      counter: 0,
      name: "ada",
    });
    expect(() => broker.sessions.confirm(first, "ada", 1)).toThrow();
    session = broker.sessions.confirm(first, "k", 1);
    expect(broker.sessions.who(first)).toBeNull();
    expect(broker.sessions.isFresh(session)).toBe(true);
  });

  it("keeps passkeys to their owners", () => {
    const { principal: admin } = join_("manager", "Ada");
    const { principal: editor } = join_("editor", "Eve");
    const key = (id: string) => ({ id, publicKey: "pk", counter: 0, name: id });
    broker.passkeys.create(owner, key("owner-key"));
    broker.passkeys.create(editor, key("eve-key"));
    expect(broker.passkeys.find(editor).map((k) => k.id)).toEqual(["eve-key"]);
    expect(() => broker.passkeys.find(editor, owner.id)).toThrow(/not allowed/);
    expect(() => broker.passkeys.remove(editor, "owner-key")).toThrow(/not allowed/);
    expect(() => broker.passkeys.remove(admin, "owner-key")).toThrow(/only the owner/);
    broker.passkeys.remove(admin, "eve-key");
    expect(broker.passkeys.toCheck("eve-key")).toBeNull();
    expect(broker.passkeys.toCheck("owner-key")?.personId).toBe(owner.id);
  });

  it("asks for a passkey before adding or removing one, even with every permission", () => {
    broker.passkeys.create(owner, { id: "old-key", publicKey: "pk", counter: 0, name: "Old" });
    const unconfirmed = { ...owner, confirmed: false };
    expect(() => broker.passkeys.remove(unconfirmed, "old-key")).toThrow(/confirm it's you/);
    expect(() =>
      broker.passkeys.create(unconfirmed, { id: "new", publicKey: "pk", counter: 0, name: "New" }),
    ).toThrow(/confirm it's you/);
    broker.passkeys.remove(owner, "old-key");
    expect(broker.passkeys.toCheck("old-key")).toBeNull();
  });

  it("lets someone rename their own passkey, but never change its key or touch another's", () => {
    const { principal: editor } = join_("editor", "Eve");
    broker.passkeys.create(editor, { id: "eve-key", publicKey: "pk", counter: 0, name: "Eve" });
    broker.passkeys.create(owner, { id: "own-key", publicKey: "pk", counter: 0, name: "Own" });
    const { passkeys } = broker.asPerson(editor).content;
    passkeys.update({ id: "eve-key" }, { name: "Laptop" });
    expect(passkeys.get({ id: "eve-key" })?.name).toBe("Laptop");
    expect(broker.passkeys.find(editor)[0]?.createdAt).toBeTruthy();
    expect(() => passkeys.update({ id: "eve-key" }, { publicKey: "other" })).toThrow(/not allowed/);
    expect(() => passkeys.get({ id: "own-key" })).toThrow(/not allowed/);
    expect(() =>
      broker
        .asPerson(editor)
        .content.sessions.update({ personId: editor.id }, { verifiedAt: "2030-01-01T00:00:00Z" }),
    ).toThrow(/not allowed/);
  });

  it("a restore keeps today's passkeys", async () => {
    const backup = broker.backups.create(owner);
    broker.passkeys.create(owner, { id: "new-key", publicKey: "pk", counter: 0, name: "New" });
    await broker.backups.restore(owner, backup.name);
    expect(broker.passkeys.toCheck("new-key")).not.toBeNull();
  });
});
