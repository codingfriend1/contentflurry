import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, ContentFlurryError, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };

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

function join_(role: "admin" | "editor" | "author", name = "Sam") {
  const token = broker.createInvite(owner, { name, role });
  return broker.acceptInvite(token, { name, device: "Safari on Mac" });
}

describe("people", () => {
  it("invites someone with a one-time link that only works once and expires", () => {
    const token = broker.createInvite(owner, { name: "Sam", role: "editor" });
    expect(broker.inviteInfo(token)).toEqual({
      name: "Sam",
      roles: [{ id: "editor" }],
      groups: [],
      existing: false,
      endsAt: null,
    });
    const { principal, session } = broker.acceptInvite(token, { name: "Sam Lee" });
    expect(principal).toMatchObject({ kind: "user", name: "Sam Lee", role: "editor" });
    expect(broker.sessionPrincipal(session)?.id).toBe(principal.id);
    expect(() => broker.acceptInvite(token)).toThrow(ContentFlurryError);

    const late = broker.createInvite(owner, { name: "Kim", role: "viewer" });
    time = new Date(time.getTime() + 8 * 86_400_000);
    expect(broker.inviteInfo(late)).toBeNull();
    expect(() => broker.acceptInvite(late)).toThrow(ContentFlurryError);
  });

  it("stores only hashes of links and sessions", () => {
    const token = broker.createInvite(owner, { name: "Sam", role: "editor" });
    const { session } = broker.acceptInvite(token);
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
    const post = broker.createDraft(editor, "post", { title: "Hello", slug: "hello" });
    broker.publish(editor, post.id);
    expect(broker.get(owner, post.id).status).toBe("published");
    expect(() => broker.people(editor)).toThrow(/not allowed/);
    expect(() => broker.createInvite(editor, { name: "X", role: "viewer" })).toThrow(/not allowed/);
    expect(() => broker.setGrants(editor, "agent:claude", ["content:publish:*"])).toThrow(
      /not allowed/,
    );
    expect(() => broker.approvePlugin(editor, "newsletter", [])).toThrow(/not allowed/);
    expect(() => broker.setAccess(editor, editor.id, { roles: ["admin"] })).toThrow(/not allowed/);
  });

  it("keeps the owner and admins safe from people who aren't the owner", () => {
    const { principal: admin } = join_("admin", "Ada");
    const { principal: editor } = join_("editor", "Eve");
    expect(() => broker.createInvite(admin, { name: "X", role: "admin" })).toThrow(
      /only the owner/,
    );
    expect(() => broker.setAccess(admin, owner.id, { roles: ["viewer"] })).toThrow(
      /only the owner/,
    );
    expect(() => broker.removePerson(admin, owner.id)).toThrow(/only the owner/);
    expect(() => broker.setAccess(owner, editor.id, { roles: ["owner"] })).toThrow(/isn't a role/);
    broker.setAccess(admin, editor.id, { roles: ["author"] });
    expect(broker.principal(editor).role).toBe("author");
    const second = join_("admin", "Bo").principal;
    expect(() => broker.signOutEverywhere(admin, second.id)).toThrow(/only the owner/);
    broker.signOutEverywhere(owner, second.id);
  });

  it("removing someone signs them out, voids their links and takes their permissions", () => {
    const { principal: editor, session } = join_("editor");
    const link = broker.createInvite(owner, { name: editor.name, principalId: editor.id });
    broker.removePerson(owner, editor.id);
    expect(broker.sessionPrincipal(session)).toBeNull();
    expect(broker.inviteInfo(link)).toBeNull();
    expect(broker.principal(editor).grants).toEqual([]);
    expect(broker.principal(editor).role).toBeUndefined();
    expect(broker.people(owner).map((p) => p.name)).toEqual(["Owner"]);
    expect(() => broker.removePerson(owner, owner.id)).toThrow();
  });

  it("signs someone out everywhere, and lets them sign in again with a new link", () => {
    const { principal: editor, session } = join_("editor");
    const other = broker.startSession(editor.id, "Chrome on Windows");
    expect(broker.people(owner).find((p) => p.id === editor.id)?.sessions).toHaveLength(2);
    broker.signOutEverywhere(editor, editor.id);
    expect(broker.sessionPrincipal(session)).toBeNull();
    expect(broker.sessionPrincipal(other)).toBeNull();
    const again = broker.acceptInvite(
      broker.createInvite(owner, { name: "", principalId: editor.id }),
    );
    expect(again.principal.id).toBe(editor.id);
  });

  it("sessions expire after 30 days", () => {
    const { session } = join_("editor");
    time = new Date(time.getTime() + 31 * 86_400_000);
    expect(broker.sessionPrincipal(session)).toBeNull();
  });

  it("a restore keeps today's people and sessions", async () => {
    const { principal: editor, session } = join_("editor");
    const backup = broker.backup(owner);
    broker.removePerson(owner, editor.id);
    await broker.restore(owner, backup.name);
    expect(broker.sessionPrincipal(session)).toBeNull();
    expect(broker.principal(editor).grants).toEqual([]);
  });

  it("a session is fresh for ten minutes after sign-in or confirming", () => {
    const { principal, session: first } = join_("editor");
    broker.addPasskey(principal, { id: "k", publicKey: "pk", counter: 0, name: "k" });
    const other = join_("admin", "Ada");
    let session = first;
    expect(broker.sessionIsFresh(session)).toBe(true);
    time = new Date(time.getTime() + 11 * 60_000);
    expect(broker.sessionIsFresh(session)).toBe(false);
    // Someone else's passkey can't confirm it, and confirming replaces the token.
    broker.addPasskey(other.principal, { id: "ada", publicKey: "pk", counter: 0, name: "ada" });
    expect(() => broker.confirmSession(first, "ada", 1)).toThrow();
    session = broker.confirmSession(first, "k", 1);
    expect(broker.sessionPrincipal(first)).toBeNull();
    expect(broker.sessionIsFresh(session)).toBe(true);
  });

  it("keeps passkeys to their owners", () => {
    const { principal: admin } = join_("admin", "Ada");
    const { principal: editor } = join_("editor", "Eve");
    const key = (id: string) => ({ id, publicKey: "pk", counter: 0, name: id });
    broker.addPasskey(owner, key("owner-key"));
    broker.addPasskey(editor, key("eve-key"));
    expect(broker.passkeys(editor).map((k) => k.id)).toEqual(["eve-key"]);
    expect(() => broker.passkeys(editor, owner.id)).toThrow(/not allowed/);
    expect(() => broker.removePasskey(editor, "owner-key")).toThrow(/not allowed/);
    expect(() => broker.removePasskey(admin, "owner-key")).toThrow(/only the owner/);
    broker.removePasskey(admin, "eve-key");
    expect(broker.passkeyForSignIn("eve-key")).toBeNull();
    expect(broker.passkeyForSignIn("owner-key")?.principalId).toBe(owner.id);
  });

  it("a restore keeps today's passkeys", async () => {
    const backup = broker.backup(owner);
    broker.addPasskey(owner, { id: "new-key", publicKey: "pk", counter: 0, name: "New" });
    await broker.restore(owner, backup.name);
    expect(broker.passkeyForSignIn("new-key")).not.toBeNull();
  });
});
