import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, isCustomRolePermission, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
let broker: Broker;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-roles-"));
  broker = new Broker({ db: openDatabase(join(dir, "site.db")), mediaDir: join(dir, "media") });
  broker.principal(owner);
});

function person(role: string, name = "Sam") {
  const token = broker.createInvite(owner, { name, role: role as never });
  return broker.acceptInvite(token, { name }).principal;
}

describe("custom roles", () => {
  it("lets someone publish their own pages but only draft posts", () => {
    const role = broker.saveRole(owner, {
      name: "Page writer",
      permissions: [
        "content:readDrafts:page.own",
        "content:write:page.own",
        "content:publish:page.own",
        "content:write:post.own",
      ],
    });
    const sam = person(role);
    const page = broker.createDraft(sam, "page", { title: "About", slug: "about" });
    broker.publish(sam, page.id);
    const post = broker.createDraft(sam, "post", { title: "News", slug: "news" });
    expect(() => broker.publish(sam, post.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    // Someone else's page stays out of reach.
    const theirs = broker.createDraft(owner, "page", { title: "Theirs", slug: "theirs" });
    expect(() =>
      broker.updateDraft(
        sam,
        theirs.id,
        { title: "Mine now" },
        { baseVersionId: theirs.versionId },
      ),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH001" }));
  });

  it("never holds people, plugins, settings, backups or the activity log", () => {
    for (const perm of [
      "*",
      "principals:manage",
      "roles:manage",
      "plugin:approve",
      "site:restore",
      "audit:read",
      "content:write:secret-plugin-type",
    ])
      expect(() => broker.saveRole(owner, { name: "Sneaky", permissions: [perm] })).toThrow(
        expect.objectContaining({ code: "CF-AUTH004" }),
      );
    expect(isCustomRolePermission("content:delete:post.own", ["post"])).toBe(true);
    expect(isCustomRolePermission("content:delete:*", ["post"])).toBe(false);
  });

  it("changes apply at once, and a role in use can't be deleted", () => {
    const role = broker.saveRole(owner, { name: "Helper", permissions: [] });
    const sam = person(role);
    expect(() =>
      broker.createDraft(broker.principal(sam), "post", { title: "A", slug: "a" }),
    ).toThrow();
    broker.saveRole(owner, { id: role, name: "Helper", permissions: ["content:write:post.own"] });
    expect(
      broker.createDraft(broker.principal(sam), "post", { title: "A", slug: "a" }).id,
    ).toBeTruthy();

    expect(() => broker.deleteRole(owner, role)).toThrow(
      expect.objectContaining({ code: "CF-AUTH004" }),
    );
    broker.setRole(owner, sam.id, "author");
    broker.deleteRole(owner, role);
    expect(broker.customRoles(owner)).toEqual([]);
  });

  it("only the owner and admins manage roles, and names can't copy a built-in role", () => {
    const editor = person("editor", "Ed");
    expect(() => broker.saveRole(editor, { name: "Mine", permissions: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    expect(() => broker.saveRole(owner, { name: "Editor", permissions: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH004" }),
    );
  });
});
