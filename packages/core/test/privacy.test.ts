import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { tables } from "../src/data/tables.ts";
import { Broker, openDatabase, type Principal, personalData } from "../src/index.ts";
import type { Table } from "../src/query/table.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const agent: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  permissions: [
    {
      can: ["see", "create", "write", "delete", "share"],
      tables: ["all"],
      fields: ["all", "published"],
      whose: "any",
      if: true,
    },
  ],
};
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
// Distinctive, so finding either anywhere in a file means it was left behind.
const name = "zebedee@example.test";
const secretTitle = "Quokka memoir";

let dir: string;
let broker: Broker;
let person: Principal;
let post: string;
let time: Date;

const holds = (file: string, text: string) =>
  existsSync(file) && readFileSync(file).includes(Buffer.from(text));
const inBackup = (backup: string, text: string) =>
  zstdDecompressSync(readFileSync(join(dir, "backups", backup, "site.db.zst"))).includes(text);
const live = (text: string) =>
  holds(join(dir, "site.db"), text) || holds(join(dir, "site.db-wal"), text);

beforeEach(() => {
  time = new Date("2026-12-14T12:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "cf-privacy-"));
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    backupDir: join(dir, "backups"),
    mediaDir: join(dir, "media"),
    clock: () => time,
  });
  broker.principal(owner);
  const token = broker.invites.create(owner, { name, roles: ["editor"] });
  person = broker.invites.accept(token, {
    name,
    device: "Safari on Mac",
    ip: "203.0.113.0",
  }).principal;
  post = broker.createDraft(person, "posts", { title: secretTitle, slug: "quokka" }).id;
  broker.publish(person, post);
});

describe("what is kept", () => {
  it("shows everything the tables keep about people, and nothing they don't", () => {
    const kept = Object.values<Table>(tables).flatMap((t) => [
      t.about,
      ...Object.values(t.columns).flatMap((c) => c.purpose ?? []),
    ]);
    // Errors are in a file of their own, and items about people, comments too, in the content of their types.
    expect(new Set([...kept, "errors", "keptAbout", "comments"])).toEqual(
      new Set([...Object.keys(personalData), "nothing"]),
    );
  });

  it("deletes ended sign-ins and used or expired links", () => {
    broker.invites.create(owner, { name: "Someone", roles: ["reviewer"] });
    expect(broker.pruneSignIns()).toBe(1); // the link used in beforeEach; the new one still works
    time = new Date("2027-02-01T12:00:00Z");
    expect(broker.pruneSignIns()).toBe(2); // the unused link and the sign-in, both run out
  });
});

describe("a person's data", () => {
  it("exports what is held about them and nothing about anyone else", () => {
    const other = broker.invites.accept(
      broker.invites.create(owner, { name: "Other Person", roles: ["editor"] }),
      {
        name: "Other Person",
      },
    ).principal;
    broker.createDraft(other, "posts", { title: "Not theirs", slug: "not-theirs" });
    const data = broker.staff.export(person, person.id);
    expect(data.account.name).toBe(name);
    expect(data.documents.map((d) => d.data.title)).toEqual([secretTitle]);
    expect(data.sessions[0]?.device).toBe("Safari on Mac");
    expect(data.activity.some((a) => a.address)).toBe(true);
    const text = JSON.stringify(data);
    expect(text).not.toContain("Other Person");
    expect(text).not.toContain("Not theirs");
    expect(() => broker.staff.export(person, other.id)).toThrow(/CF-AUTH001|allowed|permission/i);
    expect(() => broker.staff.export(agent, person.id)).toThrow();
  });

  it("keeps their work under a placeholder, with no trace of their name in the files", () => {
    broker.staff.remove(owner, person.id);
    expect(broker.staff.former(owner).map((p) => p.id)).toEqual([person.id]);
    const done = broker.staff.erase(owner, person.id, { choice: "agreed" });
    expect(done).toEqual({ placeholder: "Former member 1", documents: 0, images: 0 });
    expect(broker.get(owner, post).status).toBe("published");
    expect(live(name)).toBe(false);
    const backup = broker.backups.create(owner);
    expect(inBackup(backup.name, name)).toBe(false);
    expect(broker.staff.former(owner)).toEqual([]);
    expect(
      broker.activity.find(owner).entries.some((e) => e.summary.includes("with their agreement")),
    ).toBe(true);
  });

  it("deletes their work and its unused images when they ask", () => {
    const unused = broker.images.create(person, { bytes: png, filename: "quokka.png" });
    const done = broker.staff.erase(owner, person.id, { choice: "asked", deleteDocuments: [post] });
    expect(done).toMatchObject({ documents: 1, images: 1 });
    expect(() => broker.get(owner, post)).toThrow();
    expect(existsSync(join(dir, "media", unused.id))).toBe(false);
    expect(live(secretTitle)).toBe(false);
    expect(live(name)).toBe(false);
    const backup = broker.backups.create(owner);
    expect(inBackup(backup.name, secretTitle) || inBackup(backup.name, name)).toBe(false);
  });

  it("erases them again when an older backup is restored", async () => {
    const before = broker.backups.create(owner);
    broker.staff.erase(owner, person.id, { choice: "asked", deleteDocuments: [post] });
    await broker.backups.restore(owner, before.name);
    expect(() => broker.get(owner, post)).toThrow();
    expect(JSON.stringify(broker.activity.find(owner).entries)).not.toContain(name);
    expect(broker.activity.find(owner).entries.length).toBeGreaterThan(0);
  });

  it("refuses agents, the owner, yourself, and work that isn't theirs, changing nothing", () => {
    const mine = broker.createDraft(owner, "posts", { title: "Mine", slug: "mine" }).id;
    expect(() => broker.staff.erase(agent, person.id, { choice: "agreed" })).toThrow();
    expect(() => broker.staff.erase(person, person.id, { choice: "agreed" })).toThrow();
    expect(() => broker.staff.erase(owner, owner.id, { choice: "agreed" })).toThrow();
    expect(() =>
      broker.staff.erase(owner, person.id, { choice: "asked", deleteDocuments: [post, mine] }),
    ).toThrow(/isn't theirs/);
    expect(broker.get(owner, post).data.title).toBe(secretTitle);
    expect(broker.staff.find(owner).some((p) => p.id === person.id)).toBe(true);
  });
});
