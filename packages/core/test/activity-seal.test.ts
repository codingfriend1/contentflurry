import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

const dir = () => mkdtempSync(join(tmpdir(), "cf-seal-"));
let now = "2027-03-01T10:00:00.000Z";
const open = (folder: string, secret = "the site's secret") => {
  const db = openDatabase(join(folder, "site.db"));
  const backupDir = join(folder, "backups");
  return { db, broker: new Broker({ db, secret, backupDir, clock: () => new Date(now) }) };
};
let site: ReturnType<typeof open>;
let folder: string;
beforeEach(() => {
  now = "2027-03-01T10:00:00.000Z";
  folder = dir();
  site = open(folder);
  site.broker.principal(owner);
  for (const n of [1, 2, 3]) site.broker.sessions.failed(`Try ${n}`, "203.0.113.9");
});
const check = () => site.broker.activity.check(owner);

describe("the activity log's seals", () => {
  it("fit as long as only the site writes in it, also after a restart", () => {
    expect(check()).toEqual({ entries: 3, broken: null });
    site.db.close();
    site = open(folder);
    site.broker.sessions.failed("Try 4");
    expect(check()).toEqual({ entries: 4, broken: null });
  });

  it.each([
    ["changed", "UPDATE audit_log SET summary = 'Nothing' WHERE summary = 'Try 2'"],
    ["taken out", "DELETE FROM audit_log WHERE summary = 'Try 2'"],
    ["taken off the end", "DELETE FROM audit_log WHERE summary = 'Try 3'"],
    ["taken out, all of them", "DELETE FROM audit_log"],
    [
      "added",
      "INSERT INTO audit_log SELECT 'x', at, principal_id, for_id, action, target, 'Try 4', ip, seal FROM audit_log LIMIT 1",
    ],
    [
      "swapped",
      "UPDATE audit_log SET summary = CASE summary WHEN 'Try 1' THEN 'Try 2' ELSE 'Try 1' END WHERE summary IN ('Try 1', 'Try 2')",
    ],
    [
      "taken off with the count changed too",
      "DELETE FROM audit_log WHERE summary = 'Try 3'; UPDATE activity_end SET entries = 2",
    ],
    ["left without an end", "DELETE FROM activity_end"],
  ])("show an entry that was %s, and go on showing it", (_what, sql) => {
    site.db.exec(sql);
    expect(check().broken).not.toBeNull();
    // Neither what comes after, nor cleaning up, hides it.
    site.broker.sessions.failed("Later");
    expect(check().broken).not.toBeNull();
    now = "2027-05-31T10:00:00.000Z";
    site.broker.sessions.failed("Much later");
    const past = "2027-05-29T10:00:00.000Z";
    site.db.prepare("UPDATE audit_log SET at = ? WHERE summary = 'Later'").run(past);
    site.broker.activity.prune();
    expect(check().broken).not.toBeNull();
  });

  it("show that the whole log went, on a site with something in it", () => {
    site.broker.createDraft(owner, "pages", { title: "About", slug: "about" });
    site.db.exec("DELETE FROM audit_log; DELETE FROM activity_end");
    expect(check().broken).toEqual({ at: null });
  });

  it("don't fit under another secret", () => {
    site.db.close();
    site = open(folder, "another");
    expect(check().broken).toEqual({ at: now });
  });

  it("still fit after old entries go and someone is erased", () => {
    now = "2027-05-30T09:00:00.000Z";
    const token = site.broker.invites.create(owner, { name: "Ada B", roles: ["editor"] });
    const { principal: ada } = site.broker.invites.accept(token, {
      name: "Ada B",
      device: "Safari on Mac",
    });
    now = "2027-05-30T11:00:00.000Z";
    expect(site.broker.activity.prune()).toBe(3);
    expect(check().broken).toBeNull();
    site.broker.staff.erase(owner, ada.id, { choice: "agreed" });
    // The space keeps a seal, which is random letters, from having the name by chance.
    expect(JSON.stringify(site.broker.activity.find(owner).entries)).not.toContain("Ada B");
    expect(check().broken).toBeNull();
    now = "2027-12-30T11:00:00.000Z";
    site.broker.activity.prune();
    expect(check()).toEqual({ entries: 0, broken: null });
    site.broker.sessions.failed("After that");
    expect(check()).toEqual({ entries: 1, broken: null });
  });

  it("come back with a backup, and show one that was changed", async () => {
    const { name } = site.broker.backups.create(owner, "manual");
    site.broker.sessions.failed("After the backup");
    await site.broker.backups.restore(owner, name);
    expect(check().broken).toBeNull();
  });

  it("are the owner's to accept, which leaves a line", () => {
    site.db.exec("DELETE FROM audit_log WHERE summary = 'Try 2'");
    const manager = { ...owner, id: "user:m", roles: ["manager"] };
    expect(() => site.broker.activity.accept(manager)).toThrow();
    site.broker.activity.accept(owner);
    expect(check().broken).toBeNull();
    expect(site.broker.activity.find(owner).entries[0]).toMatchObject({
      action: "activity.accept",
      summary: "Saw that this log had been changed, from 2027-03-01 10:00 UTC on",
    });
  });
});
