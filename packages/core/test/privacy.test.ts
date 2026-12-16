import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, notPersonal, openDatabase, type Principal, personalData } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const agent: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  sentences: [{ can: "manage", on: "everything" }],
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
  const token = broker.createInvite(owner, { name, roles: ["editor"] });
  person = broker.acceptInvite(token, {
    name,
    device: "Safari on Mac",
    ip: "203.0.113.0",
  }).principal;
  post = broker.createDraft(person, "post", { title: secretTitle, slug: "quokka" }).id;
  broker.publish(person, post);
});

describe("what is kept", () => {
  it("lists every column of the database, as personal with a purpose and lifetime, or not", () => {
    const db = openDatabase(":memory:");
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search%'",
      )
      .all() as { name: string }[];
    const actual = tables.flatMap((t) =>
      (db.prepare(`PRAGMA table_info("${t.name}")`).all() as { name: string }[]).map(
        (c) => `${t.name}.${c.name}`,
      ),
    );
    const listed = [...personalData.flatMap((d) => d.columns), ...notPersonal];
    const covered = (c: string) => listed.includes(c) || listed.includes(`${c.split(".")[0]}.*`);
    expect(actual.filter((c) => !covered(c))).toEqual([]);
    expect(listed.filter((c) => !c.endsWith(".*") && !actual.includes(c))).toEqual([]);
    for (const d of personalData) expect(d.why && d.kept).toBeTruthy();
  });

  it("deletes ended sign-ins and used or expired links", () => {
    broker.createInvite(owner, { name: "Someone", roles: ["reviewer"] });
    expect(broker.pruneSignIns()).toBe(1); // the link used in beforeEach; the new one still works
    time = new Date("2027-02-01T12:00:00Z");
    expect(broker.pruneSignIns()).toBe(2); // the unused link and the sign-in, both run out
  });
});

describe("a person's data", () => {
  it("exports what is held about them and nothing about anyone else", () => {
    const other = broker.acceptInvite(
      broker.createInvite(owner, { name: "Other Person", roles: ["editor"] }),
      {
        name: "Other Person",
      },
    ).principal;
    broker.createDraft(other, "post", { title: "Not theirs", slug: "not-theirs" });
    const data = broker.exportPerson(person, person.id);
    expect(data.account.name).toBe(name);
    expect(data.documents.map((d) => d.data.title)).toEqual([secretTitle]);
    expect(data.sessions[0]?.device).toBe("Safari on Mac");
    expect(data.activity.some((a) => a.address)).toBe(true);
    const text = JSON.stringify(data);
    expect(text).not.toContain("Other Person");
    expect(text).not.toContain("Not theirs");
    expect(() => broker.exportPerson(person, other.id)).toThrow(/CF-AUTH001|allowed|permission/i);
    expect(() => broker.exportPerson(agent, person.id)).toThrow();
  });

  it("keeps their work under a placeholder, with no trace of their name in the files", () => {
    broker.removePerson(owner, person.id);
    expect(broker.formerPeople(owner).map((p) => p.id)).toEqual([person.id]);
    const done = broker.erasePerson(owner, person.id, { choice: "agreed" });
    expect(done).toEqual({ placeholder: "Former member 1", documents: 0, images: 0 });
    expect(broker.get(owner, post).status).toBe("published");
    expect(live(name)).toBe(false);
    const backup = broker.backup(owner);
    expect(inBackup(backup.name, name)).toBe(false);
    expect(broker.formerPeople(owner)).toEqual([]);
    expect(broker.auditLog(owner).some((e) => e.summary.includes("with their agreement"))).toBe(
      true,
    );
  });

  it("deletes their work and its unused images when they ask", () => {
    const unused = broker.addMedia(person, { bytes: png, filename: "quokka.png" });
    const done = broker.erasePerson(owner, person.id, { choice: "asked", deleteDocuments: [post] });
    expect(done).toMatchObject({ documents: 1, images: 1 });
    expect(() => broker.get(owner, post)).toThrow();
    expect(existsSync(join(dir, "media", unused.id))).toBe(false);
    expect(live(secretTitle)).toBe(false);
    expect(live(name)).toBe(false);
    const backup = broker.backup(owner);
    expect(inBackup(backup.name, secretTitle) || inBackup(backup.name, name)).toBe(false);
  });

  it("erases them again when an older backup is restored", async () => {
    const before = broker.backup(owner);
    broker.erasePerson(owner, person.id, { choice: "asked", deleteDocuments: [post] });
    await broker.restore(owner, before.name);
    expect(() => broker.get(owner, post)).toThrow();
    expect(JSON.stringify(broker.auditLog(owner))).not.toContain(name);
    expect(broker.auditLog(owner).length).toBeGreaterThan(0);
  });

  it("refuses agents, the owner, yourself, and work that isn't theirs, changing nothing", () => {
    const mine = broker.createDraft(owner, "post", { title: "Mine", slug: "mine" }).id;
    expect(() => broker.erasePerson(agent, person.id, { choice: "agreed" })).toThrow();
    expect(() => broker.erasePerson(person, person.id, { choice: "agreed" })).toThrow();
    expect(() => broker.erasePerson(owner, owner.id, { choice: "agreed" })).toThrow();
    expect(() =>
      broker.erasePerson(owner, person.id, { choice: "asked", deleteDocuments: [post, mine] }),
    ).toThrow(/isn't theirs/);
    expect(broker.get(owner, post).data.title).toBe(secretTitle);
    expect(broker.people(owner).some((p) => p.id === person.id)).toBe(true);
  });
});
